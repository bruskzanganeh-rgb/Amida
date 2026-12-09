'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { PageTransition } from '@/components/ui/page-transition'
import {
  Shield,
  Award,
  TrendingUp,
  Settings,
  Building2,
  ScrollText,
  Activity,
  CreditCard,
  Ticket,
  AlertTriangle,
} from 'lucide-react'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'

import { SponsorsHub } from '@/components/admin/sponsors-hub'
import { StatsTab } from '@/components/admin/stats-tab'
import { ConfigTab } from '@/components/admin/config-tab'
import { OrganizationsTab } from '@/components/admin/organizations-tab'
import { AuditTab } from '@/components/admin/audit-tab'
import { SessionsTab } from '@/components/admin/sessions-tab'
import { StripeTab } from '@/components/admin/stripe-tab'
import { InvitationsTab } from '@/components/admin/invitations-tab'
import { ClientErrorsTab } from '@/components/admin/client-errors-tab'
import { readJsonSafe } from '@/lib/http'

type User = {
  user_id: string
  plan: string
  status: string
  stripe_customer_id: string | null
  stripe_price_id: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  admin_override: boolean
  created_at: string
  company_name: string | null
  org_number: string | null
  email: string | null
  address: string | null
  phone: string | null
  gig_count: number
  invoice_count: number
  client_count: number
  position_count: number
  gig_type_count: number
  expense_count: number
  monthly_invoices: number
  monthly_scans: number
  city: string | null
  postal_code: string | null
  country_code: string | null
  categories: { id: string; name: string }[]
  instruments_text: string | null
  last_active?: string | null
  recent_activity_count?: number
  members?: {
    user_id: string
    role: string
    email: string | null
    gig_count: number
    invoice_count: number
    expense_count: number
  }[]
}

type Sponsor = {
  id: string
  name: string
  logo_url: string | null
  tagline: string | null
  website_url: string | null
  instrument_category_id: string
  active: boolean | null
  priority: number | null
  display_prefix: string | null
  target_city: string | null
  target_country: string | null
  target_cities: string[] | null
  category_name?: string
}

type Stats = {
  totalUsers: number
  proUsers: number
  freeUsers: number
  mrr: number | null
  arr: number | null
  monthlySubscribers: number | null
  yearlySubscribers: number | null
  adminSetPro: number
  totalImpressions: number
}

type InstrumentCategory = {
  id: string
  name: string
  name_en?: string | null
  slug?: string
  sort_order?: number
  instrument_count?: number
}

type ConfigEntry = {
  key: string
  value: string
}

type StripeData = {
  metrics: {
    mrr: number | null
    arr: number | null
    monthlyCount: number | null
    yearlyCount: number | null
    adminSetCount: number
    activePro: number
    cancelingCount: number
    pastDueCount: number
  }
  events: {
    id: number
    table_name: string
    record_id: string
    action: string
    old_data: Record<string, unknown> | null
    new_data: Record<string, unknown> | null
    changed_fields: string[] | null
    user_id: string | null
    created_at: string
  }[]
  webhookUrl: string
  webhookConfigured: boolean
}

export default function AdminPage() {
  const t = useTranslations('admin')

  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const supabase = createClient()

  const currentTab = searchParams.get('tab') || 'organizations'

  function handleTabChange(value: string) {
    const params = new URLSearchParams(searchParams.toString())
    params.set('tab', value)
    router.push(`${pathname}?${params.toString()}`, { scroll: false })
  }

  // Data
  const [users, setUsers] = useState<User[]>([])
  const [sponsors, setSponsors] = useState<Sponsor[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [categories, setCategories] = useState<InstrumentCategory[]>([])
  const [stripeData, setStripeData] = useState<StripeData | null>(null)

  // Config
  const [configValues, setConfigValues] = useState<Record<string, string>>({})
  const [savedConfig, setSavedConfig] = useState<Record<string, string> | null>(null)
  const [configLoadFailed, setConfigLoadFailed] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)

  async function checkAdmin() {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      router.push('/dashboard')
      return
    }

    const { data } = await (
      supabase.rpc as unknown as (fn: string, params: Record<string, string>) => Promise<{ data: unknown }>
    )('is_admin', { uid: user.id })
    if (!data) {
      router.push('/dashboard')
      return
    }

    setIsAdmin(true)
    setLoading(false)
    loadData()
  }

  async function loadData() {
    // Categories
    const { data: cats } = await supabase
      .from('instrument_categories')
      .select('id, name, slug, sort_order, instruments(count)')
      .order('sort_order')
    if (cats) {
      const { data: enData } = await supabase.from('instrument_categories').select('id, name_en')
      const enMap = new Map<string, string | null>()
      if (enData) for (const r of enData) enMap.set(r.id, r.name_en)
      setCategories(
        cats.map((c) => ({
          id: c.id,
          name: c.name,
          name_en: enMap.get(c.id) || null,
          slug: c.slug,
          sort_order: c.sort_order,
          instrument_count: (c.instruments as unknown as { count: number }[])?.[0]?.count || 0,
        })),
      )
    }

    // Users
    const usersRes = await fetch('/api/admin/users')
    if (usersRes.ok) {
      const parsed = await readJsonSafe<{ users?: User[] }>(usersRes)
      setUsers(parsed?.users ?? [])
    }

    // Sponsors
    const { data: sponsorData } = await supabase
      .from('sponsors')
      .select(
        'id, name, logo_url, tagline, website_url, instrument_category_id, active, priority, display_prefix, target_city, category:instrument_categories(name)',
      )
      .order('priority', { ascending: false })
    if (sponsorData) {
      const { data: geoData } = await supabase.from('sponsors').select('id, target_country, target_cities')
      const geoMap = new Map<string, { target_country: string | null; target_cities: string[] | null }>()
      if (geoData)
        for (const g of geoData) geoMap.set(g.id, { target_country: g.target_country, target_cities: g.target_cities })
      setSponsors(
        sponsorData.map((s) => ({
          id: s.id,
          name: s.name,
          logo_url: s.logo_url,
          tagline: s.tagline,
          website_url: s.website_url,
          instrument_category_id: s.instrument_category_id,
          active: s.active,
          priority: s.priority,
          display_prefix: s.display_prefix,
          target_city: s.target_city,
          target_country: geoMap.get(s.id)?.target_country || null,
          target_cities: geoMap.get(s.id)?.target_cities || null,
          category_name: s.category?.name,
        })),
      )
    }

    // Stats
    const statsRes = await fetch('/api/admin/stats')
    if (statsRes.ok) {
      const statsData = await readJsonSafe<Stats>(statsRes)
      if (statsData) setStats(statsData)
    }

    // Stripe
    const stripeRes = await fetch('/api/admin/stripe')
    if (stripeRes.ok) {
      const stripeJson = await readJsonSafe<StripeData>(stripeRes)
      if (stripeJson) setStripeData(stripeJson)
    }
  }

  useEffect(() => {
    checkAdmin()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only: checkAdmin loads initial data once
  }, [])

  async function loadConfig() {
    setConfigLoadFailed(false)
    try {
      const response = await fetch('/api/admin/config')
      if (!response.ok) throw new Error('Config unavailable')
      const result = await readJsonSafe<{ config: ConfigEntry[] }>(response)
      if (!Array.isArray(result?.config)) throw new Error('Invalid config')
      const values = Object.fromEntries(result.config.map(({ key, value }) => [key, value]))
      setConfigValues(values)
      setSavedConfig(values)
    } catch {
      setConfigLoadFailed(true)
    }
  }

  useEffect(() => {
    if (isAdmin && currentTab === 'config' && savedConfig === null) void loadConfig()
  }, [isAdmin, currentTab, savedConfig])

  async function handleSaveConfig() {
    if (!savedConfig || savingConfig) return
    const changes = Object.entries(configValues).filter(([key, value]) => savedConfig[key] !== value)
    if (!changes.length) return
    setSavingConfig(true)
    try {
      const response = await fetch('/api/admin/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes.map(([key, value]) => ({ key, value }))),
      })
      if (!response.ok) throw new Error('Save failed')
      setSavedConfig({ ...configValues })
      toast.success(t('savedConfig'))
    } catch {
      toast.error(t('configSaveFailed'))
    } finally {
      setSavingConfig(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!isAdmin) return null

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <Shield className="h-6 w-6 text-red-600" />
          <div>
            <h1 className="text-xl md:text-2xl font-semibold">{t('title')}</h1>
            <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>

        <Tabs value={currentTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTrigger value="organizations" className="gap-1.5">
              <Building2 className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('companies')}</span>
            </TabsTrigger>
            <TabsTrigger value="sponsors" className="gap-1.5">
              <Award className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('sponsors')}</span>
            </TabsTrigger>
            <TabsTrigger value="stats" className="gap-1.5">
              <TrendingUp className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('statistics')}</span>
            </TabsTrigger>
            <TabsTrigger value="stripe" className="gap-1.5">
              <CreditCard className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('stripe')}</span>
            </TabsTrigger>
            <TabsTrigger value="audit" className="gap-1.5">
              <ScrollText className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('audit')}</span>
            </TabsTrigger>
            <TabsTrigger value="sessions" className="gap-1.5">
              <Activity className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('sessions')}</span>
            </TabsTrigger>
            <TabsTrigger value="invitations" className="gap-1.5">
              <Ticket className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('invitations')}</span>
            </TabsTrigger>
            <TabsTrigger value="errors" className="gap-1.5">
              <AlertTriangle className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('errorLog')}</span>
            </TabsTrigger>
            <TabsTrigger value="config" className="gap-1.5">
              <Settings className="hidden h-4 w-4 sm:block" />
              <span className="inline">{t('config')}</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="organizations" className="mt-4">
            <OrganizationsTab users={users} setUsers={setUsers} onReload={() => loadData()} />
          </TabsContent>
          <TabsContent value="sponsors" className="mt-4">
            <SponsorsHub
              sponsors={sponsors}
              setSponsors={setSponsors}
              categories={categories}
              setCategories={setCategories}
              users={users}
              onUpdateUserCategories={(userId, cats) =>
                setUsers((prev) => prev.map((u) => (u.user_id === userId ? { ...u, categories: cats } : u)))
              }
              onReload={() => loadData()}
            />
          </TabsContent>
          <TabsContent value="stats" className="mt-4">
            <StatsTab stats={stats} />
          </TabsContent>
          <TabsContent value="stripe" className="mt-4">
            <StripeTab data={stripeData} />
          </TabsContent>
          <TabsContent value="audit" className="mt-4">
            <AuditTab users={users} />
          </TabsContent>
          <TabsContent value="sessions" className="mt-4">
            <SessionsTab users={users} />
          </TabsContent>
          <TabsContent value="invitations" className="mt-4">
            <InvitationsTab />
          </TabsContent>
          <TabsContent value="errors" className="mt-4">
            <ClientErrorsTab />
          </TabsContent>
          <TabsContent value="config" className="mt-4">
            {savedConfig === null ? (configLoadFailed ? <div role="alert">{t('configUnavailable')} <button className="underline" onClick={loadConfig}>{t('retryConfig')}</button></div> : <Skeleton className="h-32 w-full" />) : <ConfigTab
              configValues={configValues}
              setConfigValues={setConfigValues}
              savingConfig={savingConfig}
              canSave={!!savedConfig && Object.entries(configValues).some(([key, value]) => value !== savedConfig[key])}
              onSave={handleSaveConfig}
            />}
          </TabsContent>
        </Tabs>
      </div>
    </PageTransition>
  )
}
