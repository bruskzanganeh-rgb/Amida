'use client'

import useSWR from 'swr'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { readJsonSafe } from '@/lib/http'
import { ACCOUNT_DATA_CHANGED } from '@/lib/account-data-events'

const supabase = createClient()

export type Company = {
  id: string
  company_name: string
  org_number: string
  address: string
  email: string
  phone: string
  bank_account: string
  bankgiro: string | null
  iban: string | null
  bic: string | null
  bank_address: string | null
  logo_url: string | null
  country_code: string
  vat_registration_number: string | null
  late_payment_interest_text: string | null
  show_logo_on_invoice: boolean
  our_reference: string | null
  invoice_prefix: string
  next_invoice_number: number
  payment_terms_default: number
  base_currency: string
  email_inbound_address: string | null
  gig_visibility: 'personal' | 'shared'
}

export type CompanyMember = {
  id: string
  company_id: string
  user_id: string
  role: 'owner' | 'member'
  joined_at: string
  email?: string | null
  removed_at?: string | null
  full_name?: string | null
}

export function useCompany() {
  const [userId, setUserId] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null)
    })
    return () => subscription.unsubscribe()
  }, [])
  const { data, error, isLoading, mutate } = useSWR(
    userId ? ['company', userId] : null,
    async ([, expectedUserId]) => {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user || user.id !== expectedUserId) throw new Error('Account changed')

      // Get membership
      const { data: membership, error: memError } = await supabase
        .from('company_members')
        .select('*')
        .eq('user_id', user.id)
        .is('removed_at', null)
        .maybeSingle()

      if (memError) throw new Error('Could not load company membership')
      if (!membership) return null

      // Get company
      const { data: company, error: compError } = await supabase
        .from('companies')
        .select('*')
        .eq('id', membership.company_id)
        .single()

      if (compError || !company) throw new Error('Could not load company')

      // Get all members with emails via server endpoint
      const res = await fetch('/api/company/members')
      const json = await readJsonSafe<{ members?: CompanyMember[] }>(res)
      if (!res.ok || !Array.isArray(json?.members)) throw new Error('Could not load company members')
      // Reject a response issued after authentication moved to another company.
      if (json.members.some(member => member.company_id !== membership.company_id)) {
        throw new Error('Company changed')
      }
      const members = json.members

      return {
        company: company as Company,
        membership: membership as CompanyMember,
        members,
      }
    },
    {
      revalidateOnFocus: true,
      dedupingInterval: 30_000,
    },
  )

  useEffect(() => {
    const refresh = () => { void mutate() }
    window.addEventListener(ACCOUNT_DATA_CHANGED, refresh)
    return () => window.removeEventListener(ACCOUNT_DATA_CHANGED, refresh)
  }, [mutate])

  const allMembers = data?.members ?? []
  const activeMembers = allMembers.filter((m) => !m.removed_at)

  return {
    userId,
    company: data?.company ?? null,
    companyId: data?.company?.id ?? null,
    role: data?.membership?.role ?? null,
    isOwner: data?.membership?.role === 'owner',
    fullName: data?.membership?.full_name ?? null,
    members: activeMembers,
    allMembers,
    loading: userId === undefined || isLoading,
    error,
    mutate,
  }
}
