'use client'

import './user-menu.css'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useTheme } from 'next-themes'
import Link from 'next/link'
import { Shield, LogOut, Moon, Sun, ChevronDown, Settings, Crown, UserRound } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useCompany } from '@/lib/hooks/use-company'
import { useSubscription } from '@/lib/hooks/use-subscription'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export function UserMenu() {
  const t = useTranslations('nav')
  const router = useRouter()
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  const { company, fullName } = useCompany()
  const companyName = company?.company_name || ''
  const userName = fullName || ''
  const subscription = useSubscription()
  const plan = subscription.loading || subscription.loadError ? null : subscription.plan
  const [userEmail, setUserEmail] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const supabase = createClient()

  useEffect(() => {
    requestAnimationFrame(() => setMounted(true))
    let cancelled = false

    async function load() {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!session?.user || cancelled) return

      setUserEmail(session.user.email || '')

      const { data: admin } = await supabase.rpc('is_admin', { uid: session.user.id })
      if (!cancelled) setIsAdmin(!!admin)
    }

    load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSignOut() {
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={[t('accountMenu'), userName, companyName || userEmail, plan === 'team' ? 'Business' : plan].filter(Boolean).join(', ')}
          className="flex min-w-0 items-center gap-1 sm:gap-2 rounded-lg px-2 sm:px-3 py-1.5 text-[13px] font-medium transition-colors hover:bg-white/5"
          style={{ color: '#C7D2FE', background: 'rgba(255,255,255,0.03)', border: 'none', cursor: 'pointer' }}
        >
          <span className="flex min-w-0 items-center gap-1.5 text-[12px]">
            <UserRound aria-hidden="true" className="account-menu-symbol size-4 shrink-0" />
            {userName && companyName ? (
              <>
                <span className="account-menu-name truncate max-w-[50px] sm:max-w-[75px] xl:max-w-[100px]">{userName.split(' ')[0]}</span>
                <span className="account-menu-company opacity-40">·</span>
                <span className="account-menu-company truncate max-w-[60px] sm:max-w-[95px] xl:max-w-[140px]">{companyName}</span>
              </>
            ) : (
              <span className="account-menu-name truncate max-w-[100px] sm:max-w-[130px] xl:max-w-[180px]">{companyName || userEmail}</span>
            )}
            {plan !== null && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase leading-none shrink-0"
                style={
                  plan === 'free'
                    ? { background: 'rgba(245,158,11,0.2)', color: '#f59e0b' }
                    : plan === 'team'
                      ? { background: 'rgba(139,92,246,0.25)', color: '#c4b5fd' }
                      : { background: 'rgba(99,102,241,0.25)', color: '#a5b4fc' }
                }
              >
                {plan === 'free' ? 'Free' : plan === 'team' ? 'Business' : 'Pro'}
              </span>
            )}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col gap-0.5">
            {userName && <span className="break-words font-medium text-sm">{userName}</span>}
            {companyName && <span className="break-words text-sm">{companyName}</span>}
            <span className="text-xs text-muted-foreground truncate">{userEmail}</span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings" className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            {t('settings')}
          </Link>
        </DropdownMenuItem>
        {plan !== null && plan === 'free' && (
          <DropdownMenuItem asChild>
            <Link href="/settings?tab=subscription" className="flex items-center gap-2">
              <Crown className="h-4 w-4" style={{ color: '#f59e0b' }} />
              {t('upgradeToPro')}
            </Link>
          </DropdownMenuItem>
        )}
        {isAdmin && (
          <DropdownMenuItem asChild>
            <Link href="/admin" className="flex items-center gap-2">
              <Shield className="h-4 w-4" style={{ color: '#ef4444' }} />
              {t('admin')}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {mounted && (
          <DropdownMenuItem onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" style={{ color: '#fbbf24' }} />
            ) : (
              <Moon className="h-4 w-4" style={{ color: '#475569' }} />
            )}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={handleSignOut}>
          <LogOut className="h-4 w-4" />
          {t('logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
