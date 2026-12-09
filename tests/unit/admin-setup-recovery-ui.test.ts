import { createElement as h } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
vi.mock('next-intl', () => ({ useTranslations: () => (key: keyof typeof en.admin.setupRecovery) => en.admin.setupRecovery[key] }))
import { SetupRecovery } from '@/components/admin/setup-recovery'
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const row = { request_id: 'request', user_id: 'target', email: 'member@example.invalid', owner_user_id: 'owner' }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
it('shows a lookup failure instead of pretending there are no pending accounts', async () => {
 vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
 render(h(SetupRecovery, { refreshKey: 0, onRecovered: vi.fn() }))
 expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded')
 expect(screen.getByText('Check again')).toBeTruthy()
})
it('resumes once despite repeated clicks and removes only a confirmed setup', async () => {
 let finish!: (value: Response) => void
 const fetcher = vi.fn().mockResolvedValueOnce(response({ requests: [row] })).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
 vi.stubGlobal('fetch', fetcher)
 const recovered = vi.fn()
 render(h(SetupRecovery, { refreshKey: 0, onRecovered: recovered }))
 const button = await screen.findByText('Finish setup')
 fireEvent.click(button); fireEvent.click(button)
 expect(fetcher).toHaveBeenCalledTimes(2)
 expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ requestId: 'request' })
 await act(async () => finish(response({ success: true })))
 expect(recovered).toHaveBeenCalledTimes(1)
 expect(screen.queryByText(row.email)).toBeNull()
})
it('retains the request when the result is unconfirmed and allows safe retry', async () => {
 const fetcher = vi.fn().mockResolvedValueOnce(response({ requests: [row] })).mockResolvedValueOnce(response({ error: 'Still pending' }, 503)).mockResolvedValueOnce(response({ success: true }))
 vi.stubGlobal('fetch', fetcher)
 const recovered = vi.fn()
 render(h(SetupRecovery, { refreshKey: 0, onRecovered: recovered }))
 fireEvent.click(await screen.findByText('Finish setup'))
 await screen.findByText(en.admin.setupRecovery.resumeError)
 expect(screen.getByText(row.email)).toBeTruthy(); expect(recovered).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('Finish setup'))
 await waitFor(() => expect(recovered).toHaveBeenCalledTimes(1))
})

it('shows an unresolved authentication request without offering to recreate it', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ requests: [{ ...row, user_id: null }] })))
 render(h(SetupRecovery, { refreshKey: 0, onRecovered: vi.fn() }))
 await screen.findByText(en.admin.setupRecovery.awaitingIdentity)
 expect(screen.queryByText('Finish setup')).toBeNull()
 expect(screen.getByText('Check again')).toBeTruthy()
})
