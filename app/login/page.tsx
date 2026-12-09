'use client'

import styles from './login.module.css'
import { authReturnUrl } from '@/lib/auth-return-url'
import { DeletionRecoveryNotice } from '@/components/auth/deletion-recovery-notice'
import { Suspense, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Loader2 } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  )
}

function LoginForm() {
  const t = useTranslations('auth')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = searchParams.get('redirect') || '/dashboard'
  const supabase = createClient()

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const { error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      setError(error.message === 'Invalid login credentials'
        ? t('wrongCredentials')
        : error.message)
      setLoading(false)
    } else {
      const destination = authReturnUrl(window.location.origin, redirect, '/dashboard')
      router.push(destination.pathname + destination.search + destination.hash)
      router.refresh()
    }
  }

  return (
    <div className={`amida-auth-form ${styles.page}`}>
      <Card className={styles.card}>
        <CardHeader className="text-center">
          <Image
            src="/logo.png"
            alt="Amida"
            width={64}
            height={64}
            className="mx-auto mb-4"
          />
          <CardTitle className="text-2xl">Amida</CardTitle>
          <CardDescription>{t('loginDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <DeletionRecoveryNotice />
          {searchParams.get('error') === 'auth' && (
            <div role="alert" className={styles.notice}>
              <p>{t('authLinkFailed')}</p>
              <Link href="/forgot-password" className="mt-2 inline-flex items-center underline underline-offset-4" style={{ minHeight: 44 }}>
                {t('requestNewResetLink')}
              </Link>
            </div>
          )}
          <form onSubmit={handleLogin} className="space-y-4">
            {error && (
              <div role="alert" className={styles.error}>
                {error}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="email">{t('email')}</Label>
              <Input
                id="email"
                autoComplete="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <div className={styles.passwordLabel}>
                <Label htmlFor="password">{t('password')}</Label>
                <Link href="/forgot-password" className={styles.link}>
                  {t('forgotPassword')}
                </Link>
              </div>
              <Input
                id="password"
                autoComplete="current-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('loginButton')}
            </Button>
          </form>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            {t('noAccount')}{' '}
            <Link href="/signup" className={styles.link}>
              {t('createOne')}
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
