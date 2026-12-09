import { authReturnUrl } from '@/lib/auth-return-url'
import { type EmailOtpType } from '@supabase/supabase-js'
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || request.url).origin
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  const destination = authReturnUrl(origin, searchParams.get('next'), '/dashboard')

  // Default Supabase confirmation links return a PKCE code; custom email
  // templates may instead provide token_hash and type. Support both forms.
  const code = searchParams.get('code')
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(destination)
    return NextResponse.redirect(`${origin}/login?error=auth`)
  }

  if (token_hash && type) {
    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ type, token_hash })
    if (!error) {
      return NextResponse.redirect(type === 'recovery' ? new URL('/reset-password', origin) : destination)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`)
}
