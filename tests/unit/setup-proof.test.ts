import { expect, it } from 'vitest'
import { validSetupProof } from '@/lib/auth/setup-proof'
const token = 'a'.repeat(64)
const created = '2026-12-04T00:00:00Z'
const now = Date.parse(created) + 1000
it('accepts a matching recent signup proof', () => expect(validSetupProof(token, token, created, now)).toBe(true))
it.each([undefined, null, '', 'short', 'b'.repeat(64), 'a'.repeat(129), {}, 'é'.repeat(64)])('rejects invalid proof %j', value => {
 expect(validSetupProof(value, token, created, now)).toBe(false)
})
it('rejects expired, future and invalid signup timestamps', () => {
 expect(validSetupProof(token, token, created, now + 3600000)).toBe(false)
 expect(validSetupProof(token, token, created, now - 2000)).toBe(false)
 expect(validSetupProof(token, token, 'invalid', now)).toBe(false)
})
