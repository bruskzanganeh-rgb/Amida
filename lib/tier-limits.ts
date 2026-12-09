import type { Plan } from '@/lib/subscription-utils'

export function readTierLimits(config: Record<string, string>, plan: Plan) {
  const read = (suffix: string) => {
    const value = config[`${plan}_${suffix}`]?.trim()
    if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new Error(`Missing or invalid ${plan}_${suffix}`)
    }
    return Number(value)
  }
  return {
    invoices: read('invoice_limit'),
    receiptScans: read('receipt_scan_limit'),
    emailSends: read('email_send_limit'),
    storageMb: read('storage_mb'),
  }
}
