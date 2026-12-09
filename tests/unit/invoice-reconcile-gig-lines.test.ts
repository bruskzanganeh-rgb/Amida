import { expect, it } from 'vitest'
import { reconcileGigLines } from '@/lib/invoices/reconcile-gig-lines'

it('keeps edited gig, manual and receipt rows when adding a second gig', () => {
  const existing = [
    { description: 'Edited performance', amount: '1050', gig_type_id: 'concert', sourceGigId: 'a' },
    { description: 'Extra rehearsal', amount: '300', gig_type_id: 'rehearsal' },
    { description: 'Hotel', amount: '30', gig_type_id: 'expense', expenseId: 'receipt' },
  ]
  const added = { description: 'Second gig', amount: '500', gig_type_id: 'concert', sourceGigId: 'b' }
  expect(reconcileGigLines(existing, new Set(['a', 'b']), [added])).toEqual([...existing, added])
  expect(existing[0].amount).toBe('1050')
})

it('deselects only generated rows of that gig, retaining receipt and incomplete manual input', () => {
  const fee = { description: 'Fee', amount: '100', gig_type_id: 'concert', sourceGigId: 'a' }
  const travel = { ...fee, description: 'Travel' }
  const receipt = { description: 'Hotel', amount: '30', gig_type_id: 'expense', expenseId: 'receipt' }
  const manual = { description: '', amount: '', gig_type_id: 'teaching' }
  expect(reconcileGigLines([fee, travel, receipt, manual], new Set(), [])).toEqual([receipt, manual])
})

it('replaces an untouched empty placeholder, but leaves one editable row when no rows remain', () => {
  const empty = { description: '', amount: '', gig_type_id: '' }
  const gig = { description: 'Fee', amount: '100', gig_type_id: 'concert', sourceGigId: 'a' }
  expect(reconcileGigLines([empty], new Set(['a']), [gig])).toEqual([gig])
  expect(reconcileGigLines([gig], new Set(), [])).toEqual([empty])
})
