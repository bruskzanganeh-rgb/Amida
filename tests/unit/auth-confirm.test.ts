// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const { verify, exchange } = vi.hoisted(() => ({ verify: vi.fn(), exchange: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { verifyOtp: verify, exchangeCodeForSession: exchange } }) }))
import { GET } from '@/app/auth/confirm/route'
beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_APP_URL', ''); verify.mockReset().mockResolvedValue({ error: null }); exchange.mockReset().mockResolvedValue({ error: null }) })
const request = (next: string, type = 'signup') => new NextRequest(`https://amida.example/auth/confirm?token_hash=test&type=${type}&next=${encodeURIComponent(next)}`)
it.each(['@evil.example', '//evil.example', '/\\evil.example', 'https://evil.example'])('blocks external confirmation return %s', async next => {
 expect((await GET(request(next))).headers.get('location')).toBe('https://amida.example/dashboard')
})
it('keeps valid local destinations', async () => { expect((await GET(request('/onboarding?step=2'))).headers.get('location')).toBe('https://amida.example/onboarding?step=2') })
it('routes recovery to password form', async () => { expect((await GET(request('/dashboard', 'recovery'))).headers.get('location')).toBe('https://amida.example/reset-password') })
it('rejects invalid confirmation', async () => { verify.mockResolvedValue({ error: new Error('expired') }); expect((await GET(request('/dashboard'))).headers.get('location')).toBe('https://amida.example/login?error=auth') })

it('accepts the PKCE confirmation code emitted by default signup emails', async () => {
 const response=await GET(new NextRequest('https://amida.example/auth/confirm?code=test-code'))
 expect(response.headers.get('location')).toBe('https://amida.example/dashboard')
 expect(exchange).toHaveBeenCalledWith('test-code')
 expect(verify).not.toHaveBeenCalled()
})
it('rejects expired PKCE codes', async () => {
 exchange.mockResolvedValue({error:new Error('expired')})
 const response=await GET(new NextRequest('https://amida.example/auth/confirm?code=expired'))
 expect(response.headers.get('location')).toBe('https://amida.example/login?error=auth')
})
