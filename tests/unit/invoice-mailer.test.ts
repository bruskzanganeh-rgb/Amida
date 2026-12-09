import { afterEach, expect, it, vi } from 'vitest'
const { construct } = vi.hoisted(() => ({ construct: vi.fn() }))
vi.mock('resend', () => ({ Resend: class { constructor(...args: unknown[]) { construct(...args) } } }))
import { invoiceMailer } from '@/lib/invoices/mailer'
afterEach(() => { vi.unstubAllEnvs(); construct.mockClear() })
it('keeps the normal provider when local test mode is off', () => {
  vi.stubEnv('AMIDA_LOCAL_RELEASE_TEST','0')
  invoiceMailer('test-key')
  expect(construct).toHaveBeenCalledWith('test-key')
})
it('uses only fixed loopback capture in the isolated local environment', () => {
  vi.stubEnv('AMIDA_LOCAL_RELEASE_TEST','1')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','http://127.0.0.1:58321')
  vi.stubEnv('NEXT_PUBLIC_APP_URL','http://127.0.0.1:3102')
  invoiceMailer(undefined)
  expect(construct).toHaveBeenCalledWith('re_local_capture_only',{baseUrl:'http://127.0.0.1:58400'})
})
it('refuses mismatched environments rather than falling back to real delivery', () => {
  vi.stubEnv('AMIDA_LOCAL_RELEASE_TEST','1')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://production.example')
  expect(() => invoiceMailer('test-key')).toThrow('Refusing')
  expect(construct).not.toHaveBeenCalled()
})
it('still rejects unconfigured normal delivery', () => {
  vi.stubEnv('AMIDA_LOCAL_RELEASE_TEST','0')
  expect(() => invoiceMailer(undefined)).toThrow('not configured')
})
