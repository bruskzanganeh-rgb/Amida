import { readJsonSafe } from '@/lib/http'

/** An HTTP success alone does not confirm that the account was removed. */
export async function confirmedAccountDeletion(response: Response): Promise<boolean> {
  const result = await readJsonSafe<{ ok?: unknown }>(response)
  return response.ok && result !== null && result.ok === true
}

export async function accountDeletionResult(response: Response): Promise<{ confirmed: boolean; reason?: 'billing' | 'ownership' | 'shared-data' | 'payer-name' | 'in-progress' | 'incomplete' }> {
  const result = await readJsonSafe<{ ok?: unknown; code?: unknown }>(response)
  if (response.ok && result?.ok === true) return { confirmed: true }
  if (response.status === 409 && result?.code === 'billing_verification_required') return { confirmed: false, reason: 'billing' }
  if (response.status === 409 && result?.code === 'company_ownership_required') return { confirmed: false, reason: 'ownership' }
  if (response.status === 409 && result?.code === 'reimbursement_name_required') return { confirmed: false, reason: 'payer-name' }
  if (response.status === 409 && result?.code === 'shared_data_review_required') return { confirmed: false, reason: 'shared-data' }
  if (response.status === 409 && result?.code === 'deletion_in_progress') return { confirmed: false, reason: 'in-progress' }
  if (response.status === 500 && result?.code === 'deletion_incomplete') return { confirmed: false, reason: 'incomplete' }
  return { confirmed: false }
}
