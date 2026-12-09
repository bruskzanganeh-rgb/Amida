import type { DeletionFile } from './account-deletion-files'

export type DeletionClaim =
  | { completed: true; step: 4 }
  | { busy: true; step: number }
  | { completed: false; busy: false; step: number; lease_token: string }

/** Server-only workflow. Adapters must bind every operation to the verified
 * account and lease. Freeze must block new data/billing writes before collecting
 * files; purgeData must be transactional and retain this deletion journal.
 * No caller-supplied files or billing identities may reach these adapters. */
export type AccountDeletionOperations = {
  claim: () => Promise<DeletionClaim>
  freezeAndPersistManifest: (token: string) => Promise<void>
  settleAndVerifyBilling: (token: string) => Promise<void>
  readManifest: (token: string) => Promise<readonly DeletionFile[]>
  removeFiles: (token: string, files: readonly DeletionFile[]) => Promise<void>
  purgeData: (token: string) => Promise<void>
  deleteAuthAndVerify: (token: string) => Promise<void>
  advance: (token: string, expectedStep: number) => Promise<{ step: number; completed: boolean }>
}

export async function runAccountDeletion(operations: AccountDeletionOperations): Promise<'completed' | 'busy'> {
  const claim = await operations.claim()
  if ('completed' in claim && claim.completed) return 'completed'
  if ('busy' in claim && claim.busy) return 'busy'
  if (!('lease_token' in claim) || !claim.lease_token || !Number.isInteger(claim.step) || claim.step < 0 || claim.step > 3) {
    throw new Error('Deletion authorization could not be confirmed')
  }
  const token = claim.lease_token
  for (let step = claim.step; step < 4; step++) {
    if (step === 0) await operations.freezeAndPersistManifest(token)
    if (step === 1) await operations.settleAndVerifyBilling(token)
    if (step === 2) await operations.removeFiles(token, await operations.readManifest(token))
    if (step === 3) {
      await operations.purgeData(token)
      await operations.deleteAuthAndVerify(token)
    }
    const result = await operations.advance(token, step)
    if (result.step !== step + 1 || result.completed !== (step === 3)) {
      throw new Error('Deletion progress could not be confirmed')
    }
  }
  return 'completed'
}
