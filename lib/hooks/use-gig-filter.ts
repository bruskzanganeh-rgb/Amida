'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useCompany } from '@/lib/hooks/use-company'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import { useSubscription } from '@/lib/hooks/use-subscription'

// ── Shared singleton state (survives across hook instances) ──
let _showOnlyMine = false
let _currentUserId = ''
let _loaded = false
let _loadError = false
let _saving = false
const _listeners = new Set<() => void>()

function notify() {
  _listeners.forEach((fn) => fn())
}

let _generation = 0
let _authUserId: string | null = null
let _unsubscribeAuth: (() => void) | null = null
function resetAccount(userId: string | null) {
  _generation++
  _authUserId = userId
  _currentUserId = ''
  _showOnlyMine = false
  _loaded = false
  _loadError = false
  _initPromise = null
  _saving = false
  notify()
}
function subscribe(listener: () => void) {
  _listeners.add(listener)
  if (!_unsubscribeAuth) {
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      const id = session?.user.id ?? null
      if (id === _authUserId) return
      resetAccount(id)
      // Do not call another auth method while the auth callback holds its lock.
      queueMicrotask(() => { void ensureLoaded() })
    })
    _unsubscribeAuth = () => subscription.unsubscribe()
  }
  return () => {
    _listeners.delete(listener)
    if (_listeners.size === 0) {
      _unsubscribeAuth?.()
      _unsubscribeAuth = null
      resetAccount(null)
    }
  }
}

function getSnapshot() {
  return { showOnlyMine: _showOnlyMine, currentUserId: _currentUserId, loaded: _loaded, loadError: _loadError, saving: _saving }
}

// Stable reference for useSyncExternalStore — returns a new object only when values change
let _cachedSnapshot = getSnapshot()
function getStableSnapshot() {
  const next = getSnapshot()
  if (
    next.showOnlyMine !== _cachedSnapshot.showOnlyMine ||
    next.currentUserId !== _cachedSnapshot.currentUserId ||
    next.loaded !== _cachedSnapshot.loaded ||
    next.loadError !== _cachedSnapshot.loadError || next.saving !== _cachedSnapshot.saving
  ) {
    _cachedSnapshot = next
  }
  return _cachedSnapshot
}

// Share one load per authenticated account.
let _initPromise: Promise<void> | null = null
function ensureLoaded() {
  if (_initPromise) return _initPromise
  const generation = _generation
  _initPromise = (async () => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (generation !== _generation) return
      _authUserId = user?.id ?? null
      if (!user) {
        _loaded = true
        notify()
        return
      }
      _currentUserId = user.id

      const { data, error } = await supabase
        .from('company_settings')
        .select('show_only_my_data')
        .eq('user_id', user.id)
        .single()

      if (generation !== _generation) return
      if (error || !data) throw new Error('Filter preference unavailable')
      _showOnlyMine = data.show_only_my_data ?? false
      _loadError = false
    } catch {
      if (generation === _generation) _loadError = true
    } finally {
      if (generation === _generation) {
        _loaded = true
        notify()
      }
    }
  })()
  return _initPromise
}

async function toggleShowOnlyMine(onError: () => void) {
  if (_saving || !_loaded || _loadError) return
  _saving = true
  notify()
  const generation = _generation
  const newValue = !_showOnlyMine
  try {
    const supabase = createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (generation !== _generation) return
    if (authError || !user || user.id !== _currentUserId) throw new Error('Account changed')
    const { data, error } = await supabase.from('company_settings')
      .update({ show_only_my_data: newValue }).eq('user_id', user.id)
      .select('user_id').single()
    if (error || data?.user_id !== user.id) throw new Error('Filter preference not saved')
    if (generation !== _generation || _currentUserId !== user.id) return
    _showOnlyMine = newValue
    notify()
  } catch {
    if (generation === _generation) onError()
  } finally {
    if (generation === _generation) { _saving = false; notify() }
  }
}

function retryPreference() {
  _generation++
  _initPromise = null
  _loaded = false
  _loadError = false
  notify()
  void ensureLoaded()
}

// ── Hook ──
export function useGigFilter() {
  const t = useTranslations('toast')
  const { company, members } = useCompany()
  const { isTeam } = useSubscription()

  const state = useSyncExternalStore(subscribe, getStableSnapshot, getStableSnapshot)

  useEffect(() => {
    ensureLoaded()
  }, [])

  const isSharedMode = isTeam && company?.gig_visibility === 'shared' && members.length > 1
  const shouldFilter = !!isSharedMode && state.showOnlyMine

  const toggle = useCallback(() => {
    void toggleShowOnlyMine(() => toast.error(t('filterSaveError')))
  }, [t])

  return {
    showOnlyMine: state.showOnlyMine,
    isSharedMode: !!isSharedMode,
    shouldFilter,
    currentUserId: state.currentUserId,
    toggleShowOnlyMine: toggle,
    loaded: state.loaded,
    loadError: state.loadError,
    saving: state.saving,
    retry: retryPreference,
  }
}
