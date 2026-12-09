'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { SWRConfig } from 'swr'
import { createClient } from '@/lib/supabase/client'

// A fresh cache per signed-in identity. Old in-flight reads can only populate
// the discarded provider, never the next account's screens.
export function AccountDataBoundary({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [identity, setIdentity] = useState({ id: null as string | null, generation: 0 })
  useEffect(() => {
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      const id = session?.user.id ?? null
      // A sign-out and sign-in can be batched in one render. Keep that session
      // boundary even when the final user ID happens to be the same.
      setIdentity(previous => previous.id === id ? previous : { id, generation: previous.generation + 1 })
    })
    return () => subscription.unsubscribe()
  }, [])
  if (!identity.id) return fallback
  return <SWRConfig key={identity.generation} value={{ provider: () => new Map() }}>{children}</SWRConfig>
}
