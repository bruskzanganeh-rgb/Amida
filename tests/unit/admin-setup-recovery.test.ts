import { beforeEach, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
const m = vi.hoisted(() => ({ verify: vi.fn(), rpc: vi.fn(), setup: vi.fn() }))
vi.mock('@/lib/admin', () => ({ verifyAdmin: m.verify }))
vi.mock('@/lib/admin-user-setup', () => ({ initializeAdminUser: m.setup }))
import { GET, POST } from '@/app/api/admin/users/setup-recovery/route'
const id = 'a3421c53-e7a1-4d02-99ef-fd3ec9d84501'
const pending = { request_id: id, user_id: 'target', email: 'test@example.invalid', company_name: 'Test', owner_user_id: 'owner' }
const client = { rpc: m.rpc }
const request = (body: unknown) => new Request('http://localhost/api/admin/users/setup-recovery', { method: 'POST', body: JSON.stringify(body) })
beforeEach(() => {
 vi.resetAllMocks(); m.verify.mockResolvedValue({ userId: 'admin', supabase: client })
 m.rpc.mockResolvedValue({ data: [pending], error: null }); m.setup.mockResolvedValue(true)
})
it('requires administrator access before reading or resuming', async () => {
 m.verify.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
 expect((await GET()).status).toBe(403); expect((await POST(request({ requestId: id }))).status).toBe(403)
 expect(m.rpc).not.toHaveBeenCalled(); expect(m.setup).not.toHaveBeenCalled()
})
it('lists only the verified administrators requests without caching', async () => {
 const response = await GET(); expect(response.status).toBe(200)
 expect(response.headers.get('Cache-Control')).toBe('no-store')
 expect(m.rpc).toHaveBeenCalledWith('admin_setup_recovery', { p_admin_id: 'admin' })
})
it('rejects caller-supplied identity or company overrides', async () => {
 expect((await POST(request({ requestId: id, ownerUserId: 'attacker' }))).status).toBe(400)
 expect(m.setup).not.toHaveBeenCalled()
})
it('does not resume an unowned or already completed request', async () => {
 m.rpc.mockResolvedValue({ data: [], error: null })
 expect((await POST(request({ requestId: id }))).status).toBe(409); expect(m.setup).not.toHaveBeenCalled()
})
it('fails closed on a request lookup error', async () => {
 m.rpc.mockResolvedValue({ data: [pending], error: { message: 'unavailable' } })
 expect((await POST(request({ requestId: id }))).status).toBe(503); expect(m.setup).not.toHaveBeenCalled()
})
it('resumes with bound server fields and no authentication creation API', async () => {
 expect((await POST(request({ requestId: id }))).status).toBe(200)
 expect(m.setup).toHaveBeenCalledWith(client, { adminId: 'admin', userId: 'target', email: pending.email, companyName: 'Test', ownerUserId: 'owner' })
})
it('does not report success for unconfirmed setup', async () => {
 m.setup.mockResolvedValue(false)
 const response = await POST(request({ requestId: id })); expect(response.status).toBe(503)
 expect(await response.json()).toMatchObject({ setupIncomplete: true })
})

it('does not configure an identity that has not been confirmed', async () => {
 m.rpc.mockResolvedValue({ data: [{ ...pending, user_id: null }], error: null })
 expect((await POST(request({ requestId: id }))).status).toBe(409)
 expect(m.setup).not.toHaveBeenCalled()
})
