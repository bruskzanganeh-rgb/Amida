'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { readJsonSafe } from '@/lib/http'
import { createClient } from '@/lib/supabase/client'

interface SponsorData {
  id: string
  name: string
  logo_url?: string | null
  display_prefix: string | null
  website_url: string | null
}

// ── Singleton state (one fetch shared across all hook instances) ──
let _sponsor: SponsorData | null = null
let _plan: string = 'free'
let _loaded = false
let _loading = false
let _generation = 0
const _listeners = new Set<() => void>()

function notify() {
  _listeners.forEach((fn) => fn())
}

function subscribe(listener: () => void) {
  _listeners.add(listener)
  return () => {
    _listeners.delete(listener)
  }
}

type Snapshot = { sponsor: SponsorData | null; plan: string; loaded: boolean }
let _cachedSnapshot: Snapshot = { sponsor: _sponsor, plan: _plan, loaded: _loaded }
function getSnapshot(): Snapshot {
  const next: Snapshot = { sponsor: _sponsor, plan: _plan, loaded: _loaded }
  if (
    next.sponsor !== _cachedSnapshot.sponsor ||
    next.plan !== _cachedSnapshot.plan ||
    next.loaded !== _cachedSnapshot.loaded
  ) {
    _cachedSnapshot = next
  }
  return _cachedSnapshot
}

function ensureLoaded() {
  if (_loading || _loaded) return
  _loading = true
  const generation = _generation

  const supabase = createClient()

  ;(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (generation !== _generation) return
    if (!session?.user) {
      _loaded = true
      _loading = false
      notify()
      return
    }

    // Fetch plan + membership in parallel
    const [response, { data: membership, error: membershipError }] = await Promise.all([
      fetch('/api/subscription'),
      supabase.from('company_members').select('company_id').eq('user_id', session.user.id).is('removed_at', null).maybeSingle(),
    ])
    const data = await readJsonSafe<{plan: string}>(response)
    if (generation !== _generation) return
    if (!response.ok || !data || membershipError) throw new Error('Sponsor context unavailable')
    _plan = data.plan

    // Pro/Business users don't need sponsor data
    if (_plan === 'pro' || _plan === 'team') {
      _loaded = true
      _loading = false
      notify()
      return
    }

    // Get company geo data
    let userCity = ''
    let userCountry = ''
    if (membership) {
      const { data: comp } = await supabase
        .from('companies')
        .select('city, country_code')
        .eq('id', membership.company_id)
        .single()
      userCity = comp?.city || ''
      userCountry = comp?.country_code || ''
    }

    // Get user's instrument categories
    const { data: userCats } = await supabase.from('user_categories').select('category_id').eq('user_id', session.user.id)
    const categoryIds = (userCats || []).map((uc) => uc.category_id).filter(Boolean)

    if (generation !== _generation) return
    if (categoryIds.length === 0) {
      _loaded = true
      _loading = false
      notify()
      return
    }

    const { data: sponsors } = await supabase
      .from('sponsors')
      .select('id, name, logo_url, display_prefix, website_url, target_city, target_country, target_cities')
      .in('instrument_category_id', categoryIds)
      .eq('active', true)
      .order('priority', { ascending: false })

    if (generation !== _generation) return
    if (sponsors && sponsors.length > 0) {
      const lowerCity = userCity.toLowerCase()
      const cityMatch = userCity
        ? sponsors.find((s: { target_cities?: string[] | null }) =>
            s.target_cities?.some((c: string) => c.toLowerCase() === lowerCity),
          )
        : null
      const countryMatch = userCountry
        ? sponsors.find(
            (s: { target_country?: string | null; target_cities?: string[] | null }) =>
              s.target_country === userCountry && !s.target_cities?.length,
          )
        : null
      const globalMatch = sponsors.find(
        (s: { target_country?: string | null; target_cities?: string[] | null }) =>
          !s.target_country && !s.target_cities?.length,
      )
      _sponsor = cityMatch || countryMatch || globalMatch || null
    }

    _loaded = true
    _loading = false
    notify()
  })().catch(() => {
    if (generation !== _generation) return
    _sponsor = null; _loaded = false; _loading = false; notify()
  })
}

export function useSponsor() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  useEffect(() => {
    const reset = () => {
      _generation++; _sponsor = null; _plan = 'free'; _loaded = false; _loading = false
      notify(); ensureLoaded()
    }
    const { data: { subscription } } = createClient().auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') reset()
    })
    ensureLoaded()
    window.addEventListener('focus', reset)
    return () => { subscription.unsubscribe(); window.removeEventListener('focus', reset) }
  }, [])

  const isFree = state.plan === 'free'

  return {
    sponsor: state.loaded && isFree ? state.sponsor : null,
    plan: state.plan,
    isFree,
    loaded: state.loaded,
  }
}
