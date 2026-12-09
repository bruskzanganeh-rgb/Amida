import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ collect: vi.fn(), remove: vi.fn(), settle: vi.fn(), verify: vi.fn() }))
vi.mock('@/lib/account-deletion-billing', () => ({ settleDeletionBilling: m.settle, verifyDeletionBillingSettled: m.verify }))
vi.mock('@/lib/account-deletion-inventory', () => ({ collectAccountDeletionFiles: m.collect }))
vi.mock('@/lib/account-deletion-storage', () => ({ removeAccountDeletionFiles: m.remove }))
import { deleteAccountSafely } from '@/lib/account-deletion-server'
const uid = 'a1380000-0000-4000-8000-000000000001'
const token = 'a1380000-0000-4000-8000-000000000003'
function setup(fail?: string, apple = false) {
  let acknowledged = false
  let step = 0
  let files: unknown = null
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === fail) return { data: null, error: new Error('injected') }
    let data: unknown
    if (name === 'claim_account_deletion') data = { completed: false, busy: false, step, lease_token: token }
    if (name === 'account_deletion_billing') data = { provider: apple ? 'apple' : 'none', customerId: null, subscriptionId: null, appleTransactionId: apple ? '123' : null, ...(acknowledged ? {appleBillingAcknowledged:true} : {}) }
    if (name === 'acknowledge_apple_account_deletion') {
      if (args.p_confirmed !== true) return {data:null,error:new Error('Acknowledgment required')}
      acknowledged=true; data={appleBillingAcknowledged:true}
    }
    if (name === 'freeze_account_deletion') data = { frozen: true }
    if (name === 'account_deletion_files') { if (args.p_files) files = args.p_files; data = { step, files } }
    if (name === 'purge_account_deletion_data') data = true
    if (name === 'advance_account_deletion') { step++; data = { step, completed: step === 4 } }
    return { data, error: null }
  })
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }
  const auth = { deleteUser: vi.fn().mockResolvedValue({ error: null }), getUserById: vi.fn().mockResolvedValue({ data: { user: null }, error: { code: 'user_not_found' } }) }
  const admin = { rpc, from: vi.fn(() => query), storage: {}, auth: { admin: auth } }
  return { admin, auth, rpc, query }
}
beforeEach(() => {
  vi.clearAllMocks()
  m.settle.mockReset().mockImplementation(async (_user, _billing, check) => check())
  m.verify.mockReset().mockResolvedValue(undefined)
  m.collect.mockResolvedValue([{ bucket: 'expenses', path: 'receipt.pdf' }])
  m.remove.mockImplementation(async (_storage, _files, check) => check())
})
it('runs persisted manifest, storage, transactional purge and verified auth removal in order', async () => {
  const x = setup()
  expect(await deleteAccountSafely(x.admin as never, uid, 'http://localhost')).toBe('completed')
  expect(m.remove).toHaveBeenCalledWith(x.admin.storage, [{ bucket: 'expenses', path: 'receipt.pdf' }], expect.any(Function))
  expect(x.auth.deleteUser).toHaveBeenCalledWith(uid)
  expect(x.rpc.mock.calls.filter(([name]) => name === 'advance_account_deletion').map(([, args]) => args.p_expected_step)).toEqual([0, 1, 2, 3])
})
it.each(['freeze_account_deletion', 'account_deletion_files', 'account_deletion_billing', 'purge_account_deletion_data'])('stops before auth removal on %s failure', async failure => {
  const x = setup(failure)
  await expect(deleteAccountSafely(x.admin as never, uid, 'http://localhost')).rejects.toThrow()
  expect(x.auth.deleteUser).not.toHaveBeenCalled()
})
it('does not purge or delete auth after storage failure', async () => {
  const x = setup(); m.remove.mockRejectedValue(new Error('storage failed'))
  await expect(deleteAccountSafely(x.admin as never, uid, 'http://localhost')).rejects.toThrow('storage failed')
  expect(x.rpc.mock.calls.some(([name]) => name === 'purge_account_deletion_data')).toBe(false)
  expect(x.auth.deleteUser).not.toHaveBeenCalled()
})
it('rechecks billing after freeze before files or auth are deleted', async () => {
  const x = setup(); m.settle.mockRejectedValueOnce(new Error('Billing reconciliation required'))
  await expect(deleteAccountSafely(x.admin as never, uid, 'http://localhost')).rejects.toThrow('Billing')
  expect(m.remove).not.toHaveBeenCalled(); expect(x.auth.deleteUser).not.toHaveBeenCalled()
})
it('does not interpret an auth read failure as successful removal', async () => {
  const x = setup(); x.auth.getUserById.mockResolvedValue({ data: { user: null }, error: { code: 'unexpected_failure' } })
  await expect(deleteAccountSafely(x.admin as never, uid, 'http://localhost')).rejects.toBeTruthy()
  expect(x.rpc.mock.calls.some(([name, args]) => name === 'advance_account_deletion' && args.p_expected_step === 3)).toBe(false)
})
it('confirms a committed auth deletion after a lost response', async () => {
  const x = setup(); x.auth.deleteUser.mockResolvedValue({ error: new Error('connection lost') } as never)
  expect(await deleteAccountSafely(x.admin as never, uid, 'http://localhost')).toBe('completed')
})

it('persists Apple acknowledgment before collecting files and reuses it for settlement',async()=>{
 const x=setup(undefined,true)
 expect(await deleteAccountSafely(x.admin as never,uid,'http://localhost',true)).toBe('completed')
 expect(x.rpc).toHaveBeenCalledWith('acknowledge_apple_account_deletion',{p_user_id:uid,p_token:token,p_confirmed:true})
 expect(m.settle.mock.calls[0][1].appleBillingAcknowledged).toBe(true)
 expect(m.verify.mock.calls.every(call=>call[1].appleBillingAcknowledged===true)).toBe(true)
})
it.each([false,true])('does not remove files if Apple acknowledgment cannot persist (confirmed=%s)',async confirmed=>{
 const x=setup(confirmed?'acknowledge_apple_account_deletion':undefined,true)
 await expect(deleteAccountSafely(x.admin as never,uid,'http://localhost',confirmed)).rejects.toThrow()
 expect(m.collect).not.toHaveBeenCalled();expect(m.remove).not.toHaveBeenCalled();expect(x.auth.deleteUser).not.toHaveBeenCalled()
})
