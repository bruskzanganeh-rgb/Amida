import { afterEach, describe, expect, it, vi } from 'vitest'
import { completeSignupSetup } from '@/lib/auth/complete-signup-setup'
const payload = { user_id: 'test-user', setup_token: 'test-proof' }
afterEach(() => vi.unstubAllGlobals())
describe('signup setup acknowledgement', () => {
  it.each([
    [500, '{"ok":true}'],
    [200, '{"ok":false}'],
    [200, '{}'],
    [200, '<html>Unavailable</html>'],
  ])('does not continue on HTTP %s with %s', async (status, body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })))
    await expect(completeSignupSetup(payload)).rejects.toThrow()
  })
  it('can retry the same setup after a network error', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(completeSignupSetup(payload)).rejects.toThrow('Offline')
    await expect(completeSignupSetup(payload)).resolves.toBeUndefined()
    expect(fetchMock.mock.calls[0]).toEqual(fetchMock.mock.calls[1])
  })
})
