import { authReturnUrl } from '@/lib/auth-return-url'
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || request.url).origin
  const code = searchParams.get('code')
  const destination = authReturnUrl(origin, searchParams.get('next'), '/')

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // Password recovery flow — redirect to reset-password page
      const type = searchParams.get('type')
      if (type === 'recovery') {
        return NextResponse.redirect(`${origin}/reset-password`)
      }
      return NextResponse.redirect(destination)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`)
}
