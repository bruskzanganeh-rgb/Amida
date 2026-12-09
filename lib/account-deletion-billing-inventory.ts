import type Stripe from 'stripe'

type BillingReader = Pick<Stripe, 'customers' | 'subscriptions' | 'subscriptionSchedules' | 'checkout' | 'invoices' | 'invoiceItems' | 'paymentIntents'>
type OutstandingBilling = { kind: 'subscription' | 'schedule' | 'checkout' | 'invoice' | 'invoice_item' | 'payment'; id: string }

/** Read-only snapshot. A clean result is not a permanent guarantee: the workflow
 * must stop new billing changes and re-check before deleting billing references.
 * Do not cancel payments, waive debt, or delete financial history here. */
export async function inspectAccountDeletionBilling(stripe: BillingReader, userId: string, customerId: string) {
  if (!userId || !customerId) throw new Error('Billing identity required')
  const customer = await stripe.customers.retrieve(customerId)
  if (customer.deleted || customer.id !== customerId || customer.metadata.user_id !== userId) {
    throw new Error('Billing customer ownership could not be verified')
  }
  const outstanding: OutstandingBilling[] = []
  const verify = (object: { id: string; customer?: string | { id: string } | null }) => {
    const owner = typeof object.customer === 'string' ? object.customer : object.customer?.id
    if (!object.id || owner !== customerId) throw new Error('Billing object ownership could not be verified')
  }
  // Stripe's async iterators include every page, not just the first 100 objects.
  for await (const sub of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
    verify(sub)
    if (!['canceled', 'incomplete_expired'].includes(sub.status)) outstanding.push({ kind: 'subscription', id: sub.id })
  }
  for await (const schedule of stripe.subscriptionSchedules.list({ customer: customerId, limit: 100 })) {
    verify(schedule)
    if (['active', 'not_started'].includes(schedule.status)) outstanding.push({ kind: 'schedule', id: schedule.id })
  }
  for await (const session of stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 })) {
    verify(session)
    if (session.status === 'open') outstanding.push({ kind: 'checkout', id: session.id })
  }
  for await (const invoice of stripe.invoices.list({ customer: customerId, limit: 100 })) {
    verify(invoice)
    if (!['paid', 'void'].includes(invoice.status || '')) outstanding.push({ kind: 'invoice', id: invoice.id })
  }
  for await (const item of stripe.invoiceItems.list({ customer: customerId, pending: true, limit: 100 })) {
    verify(item)
    outstanding.push({ kind: 'invoice_item', id: item.id })
  }
  for await (const payment of stripe.paymentIntents.list({ customer: customerId, limit: 100 })) {
    verify(payment)
    if (!['succeeded', 'canceled'].includes(payment.status)) outstanding.push({ kind: 'payment', id: payment.id })
  }
  return { customerId, clear: outstanding.length === 0, outstanding }
}
