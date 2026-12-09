import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { recomputeBaseAmounts } from '@/lib/currency/recompute'

/**
 * Recompute all stored base-currency amounts (gigs/expenses/invoices) for the
 * caller's company against the company's current base_currency. Called after
 * the base currency is changed in Settings so totals stay correct.
 */
export async function POST() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id, role')
      .eq('user_id', user.id)
      .is('removed_at', null)
      .limit(1)
      .maybeSingle()

    if (membershipError) {
      return NextResponse.json({ error: 'Could not verify membership' }, { status: 500 })
    }
    if (!membership || membership.role !== 'owner') {
      return NextResponse.json({ error: 'Owner access required' }, { status: 403 })
    }

    const companyId = membership?.company_id
    if (!companyId) {
      return NextResponse.json({ error: 'No company found' }, { status: 400 })
    }

    const { data: company, error: companyError } = await supabase.from('companies').select('base_currency').eq('id', companyId).single()

    if (companyError || !company?.base_currency) {
      return NextResponse.json({ error: 'Could not load company currency' }, { status: 500 })
    }
    const base = company.base_currency

    // Company-wide maintenance must include private member gigs. The company ID
    // comes from the authenticated active owner above, never from request input.
    const result = await recomputeBaseAmounts(createAdminClient(), companyId, base)

    return NextResponse.json({ success: result.failures === 0, ...result })
  } catch (error) {
    console.error('Recompute base amounts error:', error)
    return NextResponse.json({ error: 'Could not recompute base amounts' }, { status: 500 })
  }
}
