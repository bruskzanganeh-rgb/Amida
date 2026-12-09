import { expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { inspectAccountDeletionBilling } from '@/lib/account-deletion-billing-inventory'
function fixture(rows: Record<string, Array<Record<string, unknown>>> = {}) {
  const list = (kind: string) => vi.fn(() => (async function* () {
    for (const row of rows[kind] || []) yield { customer: 'cus_test', ...row }
  })())
  const stripe = { customers: { retrieve: vi.fn().mockResolvedValue({ id: 'cus_test', metadata: { user_id: 'user-test' } }) },
    subscriptions: { list: list('subscription') }, subscriptionSchedules: { list: list('schedule') },
    checkout: { sessions: { list: list('checkout') } }, invoices: { list: list('invoice') },
    invoiceItems: { list: list('invoice_item') }, paymentIntents: { list: list('payment') } }
  return { stripe, run: () => inspectAccountDeletionBilling(stripe as unknown as Stripe, 'user-test', 'cus_test') }
}
it('accepts settled history without deleting it', async () => {
  const f = fixture({ subscription: [{ id: 's', status: 'canceled' }], schedule: [{ id: 'sc', status: 'released' }], invoice: [{ id: 'i', status: 'paid' }], payment: [{ id: 'p', status: 'succeeded' }] })
  expect((await f.run()).clear).toBe(true)
})
it.each(['subscription','schedule','checkout','invoice','invoice_item','payment'])('finds outstanding %s even beyond the first page-sized batch', async kind => {
  const status = { subscription: 'active', schedule: 'not_started', checkout: 'open', invoice: 'draft', payment: 'processing', invoice_item: 'pending' }[kind]
  const f = fixture({ [kind]: Array.from({ length: 101 }, (_, i) => ({ id: `${kind}-${i}`, status })) })
  const result = await f.run()
  expect(result.clear).toBe(false); expect(result.outstanding).toHaveLength(101)
  expect(result.outstanding[100]).toEqual({ kind, id: `${kind}-100` })
})
it('rejects a customer belonging to another account before listing objects', async () => {
  const f = fixture(); f.stripe.customers.retrieve.mockResolvedValue({ id: 'cus_test', metadata: { user_id: 'other' } })
  await expect(f.run()).rejects.toThrow('ownership'); expect(f.stripe.subscriptions.list).not.toHaveBeenCalled()
})
it('rejects an object belonging to another customer', async () => {
  const f = fixture({ invoice: [{ id: 'i', status: 'paid', customer: 'other' }] })
  await expect(f.run()).rejects.toThrow('ownership')
})
it('propagates partial inventory failure instead of reporting clear', async () => {
  const f = fixture(); f.stripe.invoices.list.mockImplementation(() => (async function* () { throw new Error('network unavailable') })())
  await expect(f.run()).rejects.toThrow('network unavailable')
})
