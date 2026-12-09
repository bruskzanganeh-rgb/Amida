import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { UsageSummary } from '@/components/dashboard/usage-summary'

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/lib/hooks/use-subscription', () => ({
  useSubscription: () => ({
    plan: 'free',
    usage: { invoice_count: 0, receipt_scan_count: 3 },
    limits: { invoices: 5, receiptScans: Infinity },
    storageQuota: { usedBytes: 1024 * 1024, limitBytes: 2 * 1024 * 1024 },
  }),
}))

it('shows zero, unlimited and partially used allowances accurately', () => {
  const view = document.createElement('div')
  view.innerHTML = renderToStaticMarkup(createElement(UsageSummary))
  expect(view.textContent).toContain('0/5')
  expect(view.textContent).toContain('3/∞')
  expect(view.textContent).toContain('1 MB/2 MB')
  expect(Array.from(view.querySelectorAll<HTMLElement>('[style]'), bar => bar.style.width))
    .toEqual(['0%', '0%', '50%'])
})
