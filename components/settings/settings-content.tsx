'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { confirmedWrite } from '@/lib/confirmed-write'
import { useCompany } from '@/lib/hooks/use-company'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import bankLayout from './bank-layout.module.css'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Building2,
  CreditCard,
  Loader2,
  Calendar,
  Copy,
  Check,
  Send,
  Crown,
  Globe,
  Key,
  Lock,
  Users,
  User,
  MessageSquare,
  AlertTriangle,
} from 'lucide-react'
import { SubscriptionSettings } from '@/components/settings/subscription-settings'
import { ApiKeysSettings } from '@/components/settings/api-keys-settings'
import { TIMEZONE_OPTIONS, DEFAULT_TIMEZONE } from '@/lib/timezones'
import { TeamSettings } from '@/components/settings/team-settings'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { useTranslations, useLocale } from 'next-intl'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { COUNTRY_CONFIGS, getCountryConfig } from '@/lib/country-config'
import { PageTransition } from '@/components/ui/page-transition'
import { Skeleton } from '@/components/ui/skeleton'
import { requestAccountDeletion } from '@/lib/account-deletion-request'

type CompanySettings = {
  id: string
  company_name: string
  org_number: string
  address: string
  postal_code: string
  city: string
  email: string
  phone: string
  bank_account: string
  bankgiro: string
  iban: string
  bic: string
  bank_address: string
  logo_url: string | null
  vat_registration_number: string | null
  late_payment_interest_text: string | null
  show_logo_on_invoice: boolean | null
  our_reference: string | null
  invoice_bcc_email: string | null
  base_currency: string | null
  locale: string | null
  country_code: string | null
  calendar_token: string | null
  timezone: string | null
}

export default function SettingsPage() {
  const t = useTranslations('settings')
  const tToast = useTranslations('toast')
  const tc = useTranslations('common')
  const locale = useLocale()

  const [settings, setSettings] = useState<CompanySettings | null>(null)
  const [fullName, setFullName] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [savingPreference, setSavingPreference] = useState(false)
  const [savingName, setSavingName] = useState(false)
  const [calendarCopied, setCalendarCopied] = useState(false)
  const [userId, setUserId] = useState<string>('')
  const [companyId, setCompanyId] = useState<string>('')
  const [canEditCompany, setCanEditCompany] = useState(false)
  // Base currency at load time, to detect a change on save and trigger a recompute.
  const initialBaseCurrencyRef = useRef<string | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [payerName, setPayerName] = useState('')
  const [needsPayerName, setNeedsPayerName] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [appleDeletionConfirmed, setAppleDeletionConfirmed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deletingRef = useRef(false)

  const supabase = createClient()
  const { isTeam, subscription, loading: subscriptionLoading } = useSubscription()
  const appleBilling = subscription?.payment_provider === 'apple'
  const { mutate: mutateCompany } = useCompany()
  const searchParams = useSearchParams()
  const deletionDescription = loadError
    ? t('deleteAccountSettingsUnavailable')
    : companyId && !canEditCompany
      ? t('deleteAccountMemberNotice')
      : t(appleBilling ? 'deleteAccountAppleDesc' : 'deleteAccountDesc')
  const countryConfig = getCountryConfig(settings?.country_code || 'SE')

  // Default to subscription tab if coming from Stripe checkout or upgrade link
  const defaultTab = searchParams.get('tab') || (searchParams.get('upgrade') ? 'subscription' : 'company')
  const [activeTab, setActiveTab] = useState(defaultTab)
  // The API is kept for existing integrations but no longer offered: the tab is
  // shown only to users who already have a key.
  const [hasApiKeys, setHasApiKeys] = useState(false)
  useEffect(() => {
    let cancelled = false
    supabase
      .from('api_keys')
      .select('id', { count: 'exact', head: true })
      .then(({ count }) => {
        if (cancelled) return
        const has = (count ?? 0) > 0
        setHasApiKeys(has)
        if (!has) setActiveTab((tab) => (tab === 'api' ? 'company' : tab))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const settingsTabsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = settingsTabsRef.current?.querySelector<HTMLElement>('[role=tablist]')
    const tab = list?.querySelector<HTMLElement>('[data-state=active]')
    if (!list || !tab) return
    const listRect = list.getBoundingClientRect()
    const tabRect = tab.getBoundingClientRect()
    if (tabRect.left < listRect.left || tabRect.right > listRect.right) {
      list.scrollLeft += tabRect.left - listRect.left - (list.clientWidth - tabRect.width) / 2
    }
  }, [activeTab, loading])

  // Generate calendar URLs with user parameter and auth token
  const calendarToken = settings?.calendar_token || ''
  const calendarBaseUrl =
    typeof window !== 'undefined' && userId && calendarToken
      ? `${window.location.origin}/api/calendar/feed?user=${userId}&token=${calendarToken}`
      : ''
  const localCalendar =
    typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  const calendarUrl = calendarBaseUrl
  const sharedCalendarUrl = calendarBaseUrl ? `${calendarBaseUrl}&scope=shared` : ''

  const [sharedCalendarCopied, setSharedCalendarCopied] = useState(false)

  async function copyCalendarUrl() {
    setCalendarCopied(false)
    try {
      await navigator.clipboard.writeText(calendarUrl)
      setCalendarCopied(true)
      setTimeout(() => setCalendarCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy:', err)
      toast.error(tToast('copyError'))
    }
  }

  async function copySharedCalendarUrl() {
    setSharedCalendarCopied(false)
    try {
      await navigator.clipboard.writeText(sharedCalendarUrl)
      setSharedCalendarCopied(true)
      setTimeout(() => setSharedCalendarCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy:', err)
      toast.error(tToast('copyError'))
    }
  }

  useEffect(() => {
    let cancelled = false
    async function loadSettings() {
      setLoading(true)
      setLoadError(false)
      setSettings(null)
      setCanEditCompany(false)
      try {
        // Get current user first
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (cancelled) return
        if (!user) throw new Error('Authentication required')
        setUserId(user.id)

        // Load personal prefs from company_settings
        const { data: personalSettings, error: psError } = await supabase
          .from('company_settings')
          .select('id, locale, calendar_token, instruments_text, timezone')
          .eq('user_id', user.id)
          .limit(1)
          .single()

        if (cancelled) return
        if (psError || !personalSettings) throw psError || new Error('Preferences unavailable')

        // Load company info from companies table
        const { data: membership, error: membershipError } = await supabase
          .from('company_members')
          .select('company_id, full_name, role')
          .eq('user_id', user.id)
          .is('removed_at', null)
          .single()
        if (cancelled) return
        if (membershipError || !membership) throw membershipError || new Error('Membership unavailable')
        setFullName(membership.full_name || '')

        if (membership) {
          setCanEditCompany(membership.role === 'owner')
          const { data: company, error: compError } = await supabase
            .from('companies')
            .select('*')
            .eq('id', membership.company_id)
            .single()

          if (cancelled) return
          if (compError || !company) throw compError || new Error('Company unavailable')
          if (company) {
            // Merge company info + personal prefs into settings state
            setSettings({
              id: personalSettings.id,
              company_name: company.company_name,
              org_number: company.org_number,
              address: company.address,
              postal_code: company.postal_code || '',
              city: company.city || '',
              email: company.email,
              phone: company.phone,
              bank_account: company.bank_account,
              bankgiro: company.bankgiro || '',
              iban: company.iban || '',
              bic: company.bic || '',
              bank_address: company.bank_address || '',
              logo_url: company.logo_url,
              vat_registration_number: company.vat_registration_number,
              late_payment_interest_text: company.late_payment_interest_text,
              show_logo_on_invoice: company.show_logo_on_invoice,
              our_reference: company.our_reference,
              invoice_bcc_email: company.invoice_bcc_email,
              base_currency: company.base_currency,
              locale: personalSettings.locale || 'sv',
              country_code: company.country_code,
              calendar_token: personalSettings.calendar_token,
              timezone: personalSettings.timezone || DEFAULT_TIMEZONE,
            })
            setCompanyId(membership.company_id)
            initialBaseCurrencyRef.current = company.base_currency
          }
        }
      } catch {
        if (!cancelled) setLoadError(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadSettings()
    return () => {
      cancelled = true
    }
  }, [supabase, loadAttempt])

  async function savePersonalName() {
    if (!companyId || !userId || savingName || saving) return
    setSavingName(true)
    try {
      const saved = await confirmedWrite(
        () =>
          supabase
            .from('company_members')
            .update({ full_name: fullName || null })
            .eq('company_id', companyId)
            .eq('user_id', userId)
            .is('removed_at', null)
            .select('user_id')
            .single(),
        'user_id',
        userId,
      )
      if (!saved) throw new Error('Unconfirmed name save')
      toast.success(tToast('settingsSaved'))
      void mutateCompany()
    } catch {
      toast.error(tToast('settingsSaveUnconfirmed'))
    } finally {
      setSavingName(false)
    }
  }

  async function handleSave() {
    if (!settings || !companyId || !userId || saving || savingName) return

    setSaving(true)

    try {
      // Save company info to companies table
      if (canEditCompany) {
        const companySaved = await confirmedWrite(
          () =>
            supabase
              .from('companies')
              .update({
                company_name: settings.company_name,
                org_number: settings.org_number,
                address: settings.address,
                postal_code: settings.postal_code,
                city: settings.city,
                email: settings.email,
                phone: settings.phone,
                bank_account: settings.bank_account,
                bankgiro: settings.bankgiro,
                iban: settings.iban,
                bic: settings.bic,
                bank_address: settings.bank_address || null,
                vat_registration_number: settings.vat_registration_number,
                late_payment_interest_text: settings.late_payment_interest_text,
                our_reference: settings.our_reference,
                invoice_bcc_email: settings.invoice_bcc_email?.trim() || null,
                base_currency: settings.base_currency,
                country_code: settings.country_code,
              })
              .eq('id', companyId)
              .select('id')
              .single(),
          'id',
          companyId,
        )

        if (!companySaved) throw new Error('Unconfirmed company save')
      }

      // Save personal name to company_members
      const nameSaved = await confirmedWrite(
        () =>
          supabase
            .from('company_members')
            .update({ full_name: fullName || null })
            .eq('company_id', companyId)
            .eq('user_id', userId)
            .is('removed_at', null)
            .select('user_id')
            .single(),
        'user_id',
        userId,
      )
      if (!nameSaved) throw new Error('Unconfirmed name save')

      // Save personal prefs to company_settings
      const preferencesSaved = await confirmedWrite(
        () =>
          supabase
            .from('company_settings')
            .update({
              locale: settings.locale,
              timezone: settings.timezone,
            })
            .eq('id', settings.id)
            .select('id')
            .single(),
        'id',
        settings.id,
      )

      if (!preferencesSaved) throw new Error('Unconfirmed preference save')

      // If the base currency changed, recompute all stored converted amounts so
      // dashboard/invoice/expense totals reflect the new base currency.
      const baseChanged =
        canEditCompany && !!settings.base_currency && settings.base_currency !== initialBaseCurrencyRef.current
      if (baseChanged) {
        try {
          const res = await fetch('/api/settings/recompute-base-amounts', { method: 'POST' })
          const result = await res.json()
          if (!res.ok || result.success !== true || result.failures !== 0) {
            toast.error(tToast('currencyRecomputeError'))
            setSaving(false)
            return
          }
          initialBaseCurrencyRef.current = settings.base_currency
        } catch {
          toast.error(tToast('currencyRecomputeError'))
          setSaving(false)
          return
        }
      }

      setSaving(false)
      toast.success(tToast('settingsSaved'))
    } catch {
      toast.error(tToast('settingsSaveUnconfirmed'))
    } finally {
      void mutateCompany()
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex gap-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-20 rounded-md" />
          ))}
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-xl border p-6 space-y-4">
              <Skeleton className="h-5 w-32" />
              <div className="space-y-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const accountClosure = (
    <>
      {/* Delete account */}
      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {t('deleteAccountTitle')}
          </CardTitle>
          <CardDescription>{deletionDescription}</CardDescription>
          {companyId && canEditCompany && <CardDescription>{t('deleteAccountOwnerNotice')}</CardDescription>}
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setDeleteDialogOpen(true)}>
            {t('deleteAccountButton')}
          </Button>
        </CardContent>
      </Card>

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (deletingRef.current) return
          setDeleteDialogOpen(open)
          if (!open) {
            setDeleteConfirmText('')
            setAppleDeletionConfirmed(false)
            setNeedsPayerName(false)
            setPayerName('')
          }
        }}
      >
        <AlertDialogContent
          className="amida-settings"
          style={{
            width: 'calc(100vw - 32px)',
            maxWidth: '32rem',
            borderRadius: '0.75rem',
            maxHeight: '90dvh',
            overflowY: 'auto',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteAccountTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{deletionDescription}</AlertDialogDescription>
            {companyId && canEditCompany && (
              <AlertDialogDescription>{t('deleteAccountOwnerNotice')}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          {appleBilling && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm text-muted-foreground">{t('deleteAccountAppleWarning')}</p>
              <a
                href="https://apps.apple.com/account/subscriptions/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center underline underline-offset-4"
                style={{ minHeight: 44 }}
              >
                {t('deleteAccountAppleManage')}
              </a>
              <label className="flex items-start gap-3 text-sm" style={{ minHeight: 44, paddingBlock: 8 }}>
                <input
                  type="checkbox"
                  checked={appleDeletionConfirmed}
                  disabled={deleting}
                  onChange={(event) => setAppleDeletionConfirmed(event.target.checked)}
                  style={{ width: 20, height: 20, flexShrink: 0, marginTop: 2 }}
                />
                <span>{t('deleteAccountAppleConfirm')}</span>
              </label>
            </div>
          )}
          {needsPayerName && (
            <div className="space-y-2">
              <Label htmlFor="reimbursement-name">{t('yourName')}</Label>
              <Input
                id="reimbursement-name"
                autoComplete="name"
                maxLength={150}
                value={payerName}
                disabled={deleting}
                onChange={(event) => setPayerName(event.target.value)}
              />
              <p className="text-sm text-muted-foreground">{t('deleteAccountPayerRequired')}</p>
            </div>
          )}
          <div className="py-4">
            <Label htmlFor="delete-confirm">{t('deleteAccountConfirm')}</Label>
            <Input
              id="delete-confirm"
              style={{ minHeight: 44, fontSize: 16 }}
              disabled={deleting}
              className="mt-2"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel data-slot="button" disabled={deleting}>
              {tc('cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              data-slot="button"
              disabled={
                deleteConfirmText !== 'DELETE' ||
                (needsPayerName && !payerName.trim()) ||
                deleting ||
                subscriptionLoading ||
                (appleBilling && !appleDeletionConfirmed)
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async (e) => {
                e.preventDefault()
                if (
                  deletingRef.current ||
                  deleteConfirmText !== 'DELETE' ||
                  subscriptionLoading ||
                  (appleBilling && !appleDeletionConfirmed)
                )
                  return
                deletingRef.current = true
                setDeleting(true)
                try {
                  const result = await requestAccountDeletion(
                    userId,
                    sessionStorage,
                    appleBilling && appleDeletionConfirmed,
                    payerName.trim(),
                  )
                  if (!result.confirmed) {
                    if (result.reason === 'payer-name') {
                      setNeedsPayerName(true)
                      requestAnimationFrame(() => document.getElementById('reimbursement-name')?.focus())
                      return
                    }
                    toast.error(
                      t(
                        result.reason === 'billing'
                          ? 'deleteAccountBillingRequired'
                          : result.reason === 'ownership'
                            ? 'deleteAccountOwnershipRequired'
                            : result.reason === 'shared-data'
                              ? 'deleteAccountSharedDataRequired'
                              : result.reason === 'in-progress'
                                ? 'deleteAccountInProgress'
                                : result.reason === 'incomplete'
                                  ? 'deleteAccountIncomplete'
                                  : 'deleteAccountError',
                      ),
                    )
                    return
                  }
                  await supabase.auth.signOut()
                  window.location.href = '/login'
                } catch {
                  toast.error(t('deleteAccountError'))
                } finally {
                  deletingRef.current = false
                  setDeleting(false)
                }
              }}
            >
              {deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('deleteAccountButton')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )

  if (loadError)
    return (
      <>
        <Card role="alert">
          <CardContent className="space-y-3 pt-6">
            <p>{t('loadError')}</p>
            <Button variant="outline" onClick={() => setLoadAttempt((n) => n + 1)}>
              {tc('retry')}
            </Button>
          </CardContent>
        </Card>
        {userId && accountClosure}
      </>
    )

  return (
    <PageTransition>
      <Tabs
        ref={settingsTabsRef}
        value={activeTab}
        onValueChange={setActiveTab}
        className="amida-settings space-y-6 [&_input]:min-h-[44px] [&_[data-slot=select-trigger]]:min-h-[44px] md:[&_input]:min-h-9 md:[&_[data-slot=select-trigger]]:min-h-9"
      >
        <TabsList className="w-full overflow-x-auto justify-start">
          <TabsTrigger value="company" className="gap-2" title={t('tabCompany')}>
            <Building2 className="h-4 w-4 shrink-0" />
            <span>{t('tabCompany')}</span>
          </TabsTrigger>
          <TabsTrigger value="calendar" className="gap-2" title={t('tabCalendar')}>
            <Calendar className="h-4 w-4 shrink-0" />
            <span>{t('tabCalendar')}</span>
          </TabsTrigger>
          <TabsTrigger value="team" className="gap-2" title={t('tabTeam')}>
            <Users className="h-4 w-4 shrink-0" />
            <span>{t('tabTeam')}</span>
          </TabsTrigger>
          {hasApiKeys && (
            <TabsTrigger value="api" className="gap-2" title="API">
              <Key className="h-4 w-4 shrink-0" />
              <span>API</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="subscription" className="gap-2" title={t('tabSubscription')}>
            <Crown className="h-4 w-4 shrink-0" />
            <span>{t('tabSubscription')}</span>
          </TabsTrigger>
          <TabsTrigger value="account" className="gap-2" title={t('tabAccount')}>
            <User className="h-4 w-4 shrink-0" />
            <span>{t('tabAccount')}</span>
          </TabsTrigger>
        </TabsList>

        {/* Company Tab */}
        <TabsContent value="company" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('personalSettings')}</CardTitle>
              <CardDescription>{t('personalSettingsDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="full_name">{t('yourName')}</Label>
                <Input
                  id="full_name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={t('yourNamePlaceholder')}
                />
                <p className="text-xs text-muted-foreground">{t('yourNameHint')}</p>
                <Button variant="outline" onClick={savePersonalName} disabled={savingName || saving}>
                  {savingName && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t('saveName')}
                </Button>
              </div>

              <div className="space-y-2">
                <Label htmlFor="locale">{t('language')}</Label>
                <Select
                  value={settings?.locale || 'sv'}
                  disabled={savingPreference || saving}
                  onValueChange={async (value) => {
                    if (!settings?.id || savingPreference) return
                    setSavingPreference(true)
                    const saved = await confirmedWrite(
                      () =>
                        supabase
                          .from('company_settings')
                          .update({ locale: value })
                          .eq('id', settings.id)
                          .select('id')
                          .single(),
                      'id',
                      settings.id,
                    )
                    setSavingPreference(false)
                    if (!saved) {
                      toast.error(tToast('settingsSaveUnconfirmed'))
                      return
                    }
                    setSettings((s) => (s ? { ...s, locale: value } : null))
                    document.cookie = `NEXT_LOCALE=${value};path=/;max-age=${60 * 60 * 24 * 365}`
                    window.location.reload()
                  }}
                >
                  <SelectTrigger id="locale" className="w-full">
                    <Globe className="h-4 w-4 mr-2" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sv">Svenska</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{t('languageHint')}</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="timezone">{t('timezone')}</Label>
                <Select
                  value={settings?.timezone || DEFAULT_TIMEZONE}
                  disabled={savingPreference || saving}
                  onValueChange={async (value) => {
                    if (!settings?.id || savingPreference) return
                    setSavingPreference(true)
                    const saved = await confirmedWrite(
                      () =>
                        supabase
                          .from('company_settings')
                          .update({ timezone: value })
                          .eq('id', settings.id)
                          .select('id')
                          .single(),
                      'id',
                      settings.id,
                    )
                    setSavingPreference(false)
                    if (!saved) {
                      toast.error(tToast('settingsSaveUnconfirmed'))
                      return
                    }
                    setSettings((s) => (s ? { ...s, timezone: value } : null))
                    toast.success(tToast('settingsSaved'))
                  }}
                >
                  <SelectTrigger id="timezone" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <SelectItem key={tz.value} value={tz.value}>
                        {tz.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{t('timezoneHint')}</p>
              </div>
            </CardContent>
          </Card>
          <div className="grid gap-6 md:grid-cols-2">
            {/* Company Info */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  {t('companyInfo')}
                </CardTitle>
                <CardDescription>{t('companyInfoDesc')}</CardDescription>
                {!canEditCompany && <p className="text-sm text-muted-foreground">{t('companyOwnerManaged')}</p>}
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="company_name">{t('companyName')}</Label>
                  <Input
                    disabled={!canEditCompany}
                    id="company_name"
                    value={settings?.company_name || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, company_name: e.target.value } : null))}
                  />
                </div>

                <div className="space-y-2">
                  <Label>{t('country')}</Label>
                  <Select
                    disabled={!canEditCompany}
                    value={settings?.country_code || 'SE'}
                    onValueChange={(value) => setSettings((s) => (s ? { ...s, country_code: value } : null))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(COUNTRY_CONFIGS).map(([code, config]) => (
                        <SelectItem key={code} value={code}>
                          {config.flag} {locale === 'sv' ? config.name.sv : config.name.en}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="org_number">
                    {locale === 'sv' ? countryConfig.orgLabel.sv : countryConfig.orgLabel.en}
                  </Label>
                  <Input
                    disabled={!canEditCompany}
                    id="org_number"
                    value={settings?.org_number || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, org_number: e.target.value } : null))}
                    placeholder={countryConfig.orgPlaceholder}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address">{t('address')}</Label>
                  <Textarea
                    disabled={!canEditCompany}
                    id="address"
                    rows={3}
                    value={settings?.address || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, address: e.target.value } : null))}
                    className="resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="postal_code">{t('postalCode')}</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="postal_code"
                      value={settings?.postal_code || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, postal_code: e.target.value } : null))}
                      placeholder={settings?.country_code === 'SE' ? '123 45' : '10115'}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="city">{t('city')}</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="city"
                      value={settings?.city || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, city: e.target.value } : null))}
                      placeholder={settings?.country_code === 'SE' ? 'Stockholm' : 'Berlin'}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="email">{t('email')}</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="email"
                      type="email"
                      value={settings?.email || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, email: e.target.value } : null))}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="phone">{t('phone')}</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="phone"
                      value={settings?.phone || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, phone: e.target.value } : null))}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="our_reference">{t('ourReference')}</Label>
                  <Input
                    disabled={!canEditCompany}
                    id="our_reference"
                    value={settings?.our_reference || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, our_reference: e.target.value } : null))}
                    placeholder={t('referenceExample')}
                  />
                  <p className="text-xs text-muted-foreground">{t('ourReferenceHint')}</p>
                </div>
              </CardContent>
            </Card>

            {/* Bank & Payment */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5" />
                  {t('paymentInfo')}
                </CardTitle>
                <CardDescription>{t('paymentInfoDesc')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className={bankLayout.fields}>
                  {settings?.country_code === 'SE' && (
                    <div className="space-y-2">
                      <Label htmlFor="bankgiro">{t('bankgiro')}</Label>
                      <Input
                        disabled={!canEditCompany}
                        id="bankgiro"
                        value={settings?.bankgiro || ''}
                        onChange={(e) => setSettings((s) => (s ? { ...s, bankgiro: e.target.value } : null))}
                        placeholder="XXXX-XXXX"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="bank_account">
                      {locale === 'sv' ? countryConfig.bankLabel.sv : countryConfig.bankLabel.en}
                    </Label>
                    <Input
                      disabled={!canEditCompany}
                      id="bank_account"
                      value={settings?.bank_account || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, bank_account: e.target.value } : null))}
                      placeholder={
                        settings?.country_code === 'SE' ? t('swedishBankAccountExample') : countryConfig.bankPlaceholder
                      }
                    />
                  </div>
                </div>

                <div className={bankLayout.fields}>
                  <div className="space-y-2">
                    <Label htmlFor="iban">IBAN</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="iban"
                      value={settings?.iban || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, iban: e.target.value } : null))}
                      placeholder="SE00 0000 0000 0000 0000 0000"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="bic">BIC / SWIFT</Label>
                    <Input
                      disabled={!canEditCompany}
                      id="bic"
                      value={settings?.bic || ''}
                      onChange={(e) => setSettings((s) => (s ? { ...s, bic: e.target.value } : null))}
                      placeholder="XXXXSESS"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="bank_address">{t('bankAddress')}</Label>
                  <Textarea
                    disabled={!canEditCompany}
                    id="bank_address"
                    rows={2}
                    value={settings?.bank_address || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, bank_address: e.target.value } : null))}
                    placeholder={t('bankAddressPlaceholder')}
                    className="resize-none"
                  />
                  <p className="text-xs text-muted-foreground">{t('bankAddressHint')}</p>
                </div>

                <p className="text-xs text-muted-foreground">{t('bankAccountHint')}</p>

                <div className="space-y-2">
                  <Label htmlFor="vat_registration_number">{t('vatRegNumber')}</Label>
                  <Input
                    disabled={!canEditCompany}
                    id="vat_registration_number"
                    value={settings?.vat_registration_number || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, vat_registration_number: e.target.value } : null))}
                    placeholder="SE559087745101"
                  />
                  <p className="text-xs text-muted-foreground">{t('vatRegNumberHint')}</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="late_payment_interest_text">{t('latePaymentInterest')}</Label>
                  <Textarea
                    disabled={!canEditCompany}
                    id="late_payment_interest_text"
                    rows={2}
                    value={settings?.late_payment_interest_text || ''}
                    onChange={(e) =>
                      setSettings((s) => (s ? { ...s, late_payment_interest_text: e.target.value } : null))
                    }
                    placeholder={t('latePaymentExample')}
                    className="resize-none"
                  />
                  <p className="text-xs text-muted-foreground">{t('latePaymentInterestHint')}</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="invoice_bcc_email">{t('invoiceBccEmail')}</Label>
                  <Input
                    disabled={!canEditCompany}
                    id="invoice_bcc_email"
                    type="email"
                    value={settings?.invoice_bcc_email || ''}
                    onChange={(e) => setSettings((s) => (s ? { ...s, invoice_bcc_email: e.target.value } : null))}
                    placeholder={t('invoiceBccEmailPlaceholder')}
                  />
                  <p className="text-xs text-muted-foreground">{t('invoiceBccEmailHint')}</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="base_currency">{t('baseCurrency')}</Label>
                  <Select
                    disabled={!canEditCompany}
                    value={settings?.base_currency || 'SEK'}
                    onValueChange={(value) => setSettings((s) => (s ? { ...s, base_currency: value } : null))}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SEK">SEK — {t('currencyNameSEK')}</SelectItem>
                      <SelectItem value="NOK">NOK — {t('currencyNameNOK')}</SelectItem>
                      <SelectItem value="DKK">DKK — {t('currencyNameDKK')}</SelectItem>
                      <SelectItem value="EUR">EUR — {t('currencyNameEUR')}</SelectItem>
                      <SelectItem value="USD">USD — {t('currencyNameUSD')}</SelectItem>
                      <SelectItem value="GBP">GBP — {t('currencyNameGBP')}</SelectItem>
                      <SelectItem value="CHF">CHF — {t('currencyNameCHF')}</SelectItem>
                      <SelectItem value="CZK">CZK — {t('currencyNameCZK')}</SelectItem>
                      <SelectItem value="PLN">PLN — {t('currencyNamePLN')}</SelectItem>
                      <SelectItem value="BRL">BRL — {t('currencyNameBRL')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{t('baseCurrencyHint')}</p>
                </div>
              </CardContent>
            </Card>

            {/* Logo */}
          </div>

          {/* Save button */}
          <div className="flex justify-end border-t pt-4">
            <Button
              className="w-full sm:w-auto"
              onClick={handleSave}
              disabled={saving || savingPreference || savingName}
              size="lg"
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {canEditCompany ? tc('saveSettings') : t('savePersonalSettings')}
            </Button>
          </div>
        </TabsContent>

        {/* Calendar Tab */}
        <TabsContent value="calendar">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5" />
                {t('calendarSubscription')}
              </CardTitle>
              <CardDescription>{t('calendarSubscriptionDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {localCalendar && (
                <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 text-amber-800 dark:text-amber-300">
                  <p className="font-medium text-sm">{t('localDevTitle')}</p>
                  <p className="text-xs mt-1">{t('localDevWarning')}</p>
                </div>
              )}
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="personal-calendar-url">{isTeam ? t('personalCalendar') : t('subscriptionUrl')}</Label>
                  {isTeam && <p className="text-xs text-muted-foreground">{t('personalCalendarDesc')}</p>}
                  <div className="flex gap-2">
                    <Input id="personal-calendar-url" value={calendarUrl} readOnly className="font-mono text-sm" />
                    <Button
                      variant="outline"
                      onClick={copyCalendarUrl}
                      disabled={!calendarUrl}
                      aria-label={t('copyPersonalCalendar')}
                      className="shrink-0"
                    >
                      {calendarCopied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>

                {isTeam && (
                  <div className="space-y-2">
                    <Label htmlFor="shared-calendar-url">{t('sharedCalendar')}</Label>
                    <p className="text-xs text-muted-foreground">{t('sharedCalendarDesc')}</p>
                    <div className="flex gap-2">
                      <Input
                        id="shared-calendar-url"
                        value={sharedCalendarUrl}
                        readOnly
                        className="font-mono text-sm"
                      />
                      <Button
                        variant="outline"
                        onClick={copySharedCalendarUrl}
                        disabled={!sharedCalendarUrl}
                        aria-label={t('copySharedCalendar')}
                        className="shrink-0"
                      >
                        {sharedCalendarCopied ? (
                          <Check className="h-4 w-4 text-green-600" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid md:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-lg bg-muted/50 space-y-2">
                  <h4 className="font-medium text-sm">{t('googleCalendar')}</h4>
                  <ol className="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
                    <li>{t('googleCalendarStep1')}</li>
                    <li>{t('googleCalendarStep2')}</li>
                    <li>{t('googleCalendarStep3')}</li>
                    <li>{t('googleCalendarStep4')}</li>
                  </ol>
                </div>
                <div className="p-4 rounded-lg bg-muted/50 space-y-2">
                  <h4 className="font-medium text-sm">{t('appleCalendar')}</h4>
                  <ol className="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
                    <li>{t('appleCalendarStep1')}</li>
                    <li>{t('appleCalendarStep2')}</li>
                    <li>{t('appleCalendarStep3')}</li>
                    <li>{t('appleCalendarStep4')}</li>
                  </ol>
                </div>
              </div>

              <div className="space-y-2 pt-4 border-t">
                <Label>{t('calendarTimezone')}</Label>
                <p className="text-sm">
                  {t('calendarTimezoneManaged', { timezone: settings?.timezone || DEFAULT_TIMEZONE })}
                </p>
                <Button variant="outline" size="sm" onClick={() => setActiveTab('company')}>
                  {t('tabCompany')}
                </Button>
              </div>

              <p className="text-xs text-muted-foreground">{t('calendarAutoUpdate')}</p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Team Tab */}
        <TabsContent value="team">
          <TeamSettings />
        </TabsContent>

        {/* API Tab */}
        {hasApiKeys && (
          <TabsContent value="api">
            <ApiKeysSettings />
          </TabsContent>
        )}

        {/* Subscription Tab */}
        <TabsContent value="subscription">
          <SubscriptionSettings />
        </TabsContent>

        {/* Account Tab */}
        <TabsContent value="account" className="space-y-6">
          {/* Change password */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-5 w-5" />
                {t('changePassword')}
              </CardTitle>
              <CardDescription>{t('changePasswordDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="newPassword">{t('newPassword')}</Label>
                  <Input
                    id="newPassword"
                    autoComplete="new-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('passwordMinLength')}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">{t('confirmPassword')}</Label>
                  <Input
                    id="confirmPassword"
                    autoComplete="new-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </div>
              {newPassword && confirmPassword && newPassword !== confirmPassword && (
                <p className="text-xs text-destructive">{t('passwordMismatch')}</p>
              )}
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  disabled={
                    changingPassword || !newPassword || newPassword.length < 6 || newPassword !== confirmPassword
                  }
                  onClick={async () => {
                    setChangingPassword(true)
                    try {
                      const { data, error } = await supabase.auth.updateUser({ password: newPassword })
                      if (error || !data.user || data.user.id !== userId)
                        throw error || new Error('Unconfirmed password update')
                      toast.success(tToast('passwordChanged'))
                      setNewPassword('')
                      setConfirmPassword('')
                    } catch {
                      toast.error(tToast('passwordChangeError'))
                    } finally {
                      setChangingPassword(false)
                    }
                  }}
                >
                  {changingPassword && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t('changePassword')}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Feedback */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5" />
                {t('feedbackTitle')}
              </CardTitle>
              <CardDescription>{t('feedbackDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <a href="mailto:support@babalisk.com" className="inline-block">
                <Button variant="outline">
                  <Send className="h-4 w-4 mr-2" />
                  {t('sendFeedback')}
                </Button>
              </a>
            </CardContent>
          </Card>

          {accountClosure}
        </TabsContent>
      </Tabs>
    </PageTransition>
  )
}
