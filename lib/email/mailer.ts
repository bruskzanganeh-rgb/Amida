import { Resend } from 'resend'

/** Local release runs must never reach the real email provider. */
export function platformMailer(apiKey: string | undefined) {
  if (process.env.AMIDA_LOCAL_RELEASE_TEST === '1') {
    if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:58321' ||
      process.env.NEXT_PUBLIC_APP_URL !== 'http://127.0.0.1:3102') {
      throw new Error('Refusing email transport outside the isolated local test environment')
    }
    return new Resend('re_local_capture_only', { baseUrl: 'http://127.0.0.1:58400' })
  }
  if (!apiKey) throw new Error('Platform email is not configured. Contact admin.')
  return new Resend(apiKey)
}
