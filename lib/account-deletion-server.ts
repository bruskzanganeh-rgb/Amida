import { settleDeletionBilling, verifyDeletionBillingSettled } from './account-deletion-billing'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './types/supabase'
import { collectAccountDeletionFiles } from './account-deletion-inventory'
import { removeAccountDeletionFiles } from './account-deletion-storage'
import { runAccountDeletion } from './account-deletion-workflow'

const claimSchema = z.union([
  z.object({ completed: z.literal(true), step: z.literal(4) }),
  z.object({ busy: z.literal(true), step: z.number().int().min(0).max(3) }),
  z.object({ completed: z.literal(false), busy: z.literal(false), step: z.number().int().min(0).max(3), lease_token: z.string().uuid() }),
])
const manifestSchema = z.object({ step: z.number().int(), files: z.array(z.object({
  bucket: z.enum(['expenses', 'gig-attachments', 'company-documents']), path: z.string().min(1),
}).strict()).nullable() })

/** Uses frozen identities across retries. Shared-company policy remains gated; Apple billing requires a persisted acknowledgment. */
export async function deleteAccountSafely(admin: SupabaseClient<Database>, userId: string, projectUrl: string, appleBillingAcknowledged = false) {
  const readManifest = async (token: string) => {
    const { data, error } = await admin.rpc('account_deletion_files', { p_user_id: userId, p_token: token })
    if (error) throw error
    return manifestSchema.parse(data)
  }
  const readBilling = async (token: string) => {
    const { data, error } = await admin.rpc('account_deletion_billing', { p_user_id: userId, p_token: token })
    if (error) throw error
    return z.object({ provider: z.string(), customerId: z.string().nullable(), subscriptionId: z.string().nullable(), appleTransactionId: z.string().nullable(), appleBillingAcknowledged: z.boolean().optional() }).strict().parse(data)
  }
  const verifyBilling = async (token: string) => {
    await verifyDeletionBillingSettled(userId, await readBilling(token))
  }
  return runAccountDeletion({
    claim: async () => {
      const { data, error } = await admin.rpc('claim_account_deletion', { p_user_id: userId })
      if (error) throw error
      return claimSchema.parse(data)
    },
    freezeAndPersistManifest: async token => {
      const { data, error } = await admin.rpc('freeze_account_deletion', { p_user_id: userId, p_token: token })
      if (error) throw error
      z.object({ frozen: z.literal(true) }).parse(data)
      const billing = await readBilling(token)
      if (billing.provider === 'apple' && billing.appleBillingAcknowledged !== true) {
        const acknowledged = await admin.rpc('acknowledge_apple_account_deletion', {
          p_user_id: userId, p_token: token, p_confirmed: appleBillingAcknowledged,
        })
        if (acknowledged.error || (await readBilling(token)).appleBillingAcknowledged !== true) {
          throw new Error('Apple billing acknowledgment was not persisted')
        }
      }
      const existing = await readManifest(token)
      if (existing.files !== null) return
      const files = await collectAccountDeletionFiles(admin, userId, token, projectUrl)
      const saved = await admin.rpc('account_deletion_files', { p_user_id: userId, p_token: token, p_files: files })
      if (saved.error) throw saved.error
      const confirmed = manifestSchema.parse(saved.data)
      if (JSON.stringify(confirmed.files) !== JSON.stringify(files)) throw new Error('File manifest was not confirmed')
    },
    settleAndVerifyBilling: async token => {
      await settleDeletionBilling(userId, await readBilling(token), async () => {
        if ((await readManifest(token)).step !== 1) throw new Error('Deletion step changed')
      })
    },
    readManifest: async token => {
      const result = await readManifest(token)
      if (!result.files) throw new Error('File manifest missing')
      return result.files
    },
    removeFiles: async (token, files) => {
      await verifyBilling(token)
      await removeAccountDeletionFiles(admin.storage, files, async () => {
        const result = await readManifest(token)
        if (result.step !== 2) throw new Error('Deletion step changed')
      })
    },
    purgeData: async token => {
      await verifyBilling(token)
      const { data, error } = await admin.rpc('purge_account_deletion_data', { p_user_id: userId, p_token: token })
      if (error) throw error
      if (data !== true) throw new Error('Data removal not confirmed')
    },
    deleteAuthAndVerify: async token => {
      if ((await readManifest(token)).step !== 3) throw new Error('Deletion step changed')
      // A transport failure may follow a committed removal; only the specific
      // auth user-not-found result confirms absence, never an arbitrary 404/500.
      const removed = await admin.auth.admin.deleteUser(userId)
      const checked = await admin.auth.admin.getUserById(userId)
      if (checked.error?.code !== 'user_not_found' || checked.data.user) {
        throw removed.error || checked.error || new Error('Authentication removal not confirmed')
      }
    },
    advance: async (token, expectedStep) => {
      const { data, error } = await admin.rpc('advance_account_deletion', { p_user_id: userId, p_token: token, p_expected_step: expectedStep })
      if (error) throw error
      return z.object({ step: z.number().int(), completed: z.boolean() }).parse(data)
    },
  })
}
