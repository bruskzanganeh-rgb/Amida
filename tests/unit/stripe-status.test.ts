import { expect, it } from 'vitest'
import { storedStripeStatus } from '@/lib/stripe-status'
it.each([
 ['active','active'],['trialing','trialing'],['past_due','past_due'],['canceled','canceled'],
 ['incomplete','incomplete'],['unpaid','past_due'],['paused','past_due'],['incomplete_expired','canceled'],
] as const)('maps Stripe %s to supported database status %s', (input, expected)=>{
 expect(storedStripeStatus(input)).toBe(expected)
})
