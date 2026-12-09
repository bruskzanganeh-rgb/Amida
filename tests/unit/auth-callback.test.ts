// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const { exchange } = vi.hoisted(() => ({ exchange: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession: exchange } }),
}))
import { GET } from '@/app/auth/callback/route'

const origin = 'https://amida.example'
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', '')
  exchange.mockReset().mockResolvedValue({ error: null })
})

async function callback(next: string, type?: string) {
  const url = new URL('/auth/callback', origin)
  url.searchParams.set('code', 'test-code')
  url.searchParams.set('next', next)
  if (type) url.searchParams.set('type', type)
  return GET(new Request(url))
}

it.each([
  '@evil.example', 'https://evil.example', '//evil.example',
  '/\\evil.example', 'javascript:alert(1)', 'dashboard',
])('rejects external or non-local return destination %s', async (next) => {
  expect((await callback(next)).headers.get('location')).toBe(`${origin}/`)
})

it('preserves local paths, query parameters and fragments', async () => {
  expect((await callback('/dashboard/invoices?status=draft#list')).headers.get('location'))
    .toBe(`${origin}/dashboard/invoices?status=draft#list`)
  expect(exchange).toHaveBeenCalledWith('test-code')
})

it('always sends successful password recovery to reset-password', async () => {
  expect((await callback('/dashboard', 'recovery')).headers.get('location'))
    .toBe(`${origin}/reset-password`)
})

it('does not follow a return destination when the code is invalid', async () => {
  exchange.mockResolvedValue({ error: new Error('expired') })
  expect((await callback('/dashboard')).headers.get('location')).toBe(`${origin}/login?error=auth`)
})

it('rejects missing codes without exchanging a session', async () => {
  const response = await GET(new Request(`${origin}/auth/callback?next=/dashboard`))
  expect(response.headers.get('location')).toBe(`${origin}/login?error=auth`)
  expect(exchange).not.toHaveBeenCalled()
})

it('uses the configured public origin behind a proxy', async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://public.amida.example')
  expect((await callback('/', 'recovery')).headers.get('location'))
    .toBe('https://public.amida.example/reset-password')
})
