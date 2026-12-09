import { NextRequest } from 'next/server'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { apiSuccess, apiError } from '@/lib/api-response'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { createAdminClient } from '@/lib/supabase/admin'

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  for (const scope of ['read:gigs', 'read:invoices', 'read:expenses']) {
    const check = requireScope(auth.scopes, scope)
    if (!check.success) return apiError(check.error, check.status)
  }

  try {
    const supabase = createAdminClient()
    const { userId } = auth
    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', userId)
      .is('removed_at', null)
      .maybeSingle()
    if (membershipError) return apiError('Could not verify company membership', 503)
    if (!membership?.company_id) return apiError('Active company membership required', 403)
    const { data: company, error: companyError } = await supabase
      .from('companies')
      .select('base_currency')
      .eq('id', membership.company_id)
      .single()
    if (companyError || !company?.base_currency) return apiError('Could not verify company currency', 503)
    const baseCurrency = company.base_currency
    const now = new Date()
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const yearEnd = `${now.getUTCFullYear()}-12-31`
    const yearStart = `${now.getUTCFullYear()}-01-01`

    const [gigsRes, invoicesRes, expensesRes, yearGigsRes, yearInvoicesRes] = await Promise.all([
      // Upcoming gigs
      supabase
        .from('gigs')
        .select('id, date, project_name, venue, fee, currency, status, client:clients(name), gig_type:gig_types(name)')
        .eq('user_id', userId)
        .eq('company_id', membership.company_id)
        .neq('status', 'declined')
        .neq('status', 'draft')
        .neq('status', 'cancelled')
        .gte('date', now.toISOString().slice(0, 10))
        .lte('date', in30Days.toISOString().slice(0, 10))
        .order('date', { ascending: true })
        .limit(10),

      // Unpaid invoices
      supabase
        .from('invoices')
        .select('id, invoice_number, total, currency, due_date, status, client:clients(name)')
        .eq('user_id', userId)
        .eq('company_id', membership.company_id)
        .in('status', ['sent', 'overdue'])
        .order('due_date', { ascending: true })
        .limit(10),

      // Recent expenses
      supabase
        .from('expenses')
        .select('id, date, supplier, amount, currency, category')
        .eq('user_id', userId)
        .eq('company_id', membership.company_id)
        .gte('date', thirtyDaysAgo.toISOString().split('T')[0])
        .order('date', { ascending: false })
        .limit(10),

      // Year stats: gigs
      supabase
        .from('gigs')
        .select('fee, fee_base, currency, status')
        .eq('user_id', userId)
        .eq('company_id', membership.company_id)
        .gte('date', yearStart)
        .lte('date', yearEnd)
        .neq('status', 'declined')
        .neq('status', 'draft')
        .neq('status', 'cancelled'),

      // Year stats: invoices
      supabase
        .from('invoices')
        .select('total, total_base, currency, status')
        .eq('user_id', userId)
        .eq('company_id', membership.company_id)
        .gte('invoice_date', yearStart)
        .lte('invoice_date', yearEnd),
    ])

    if (gigsRes.error) throw gigsRes.error
    if (invoicesRes.error) throw invoicesRes.error
    if (expensesRes.error) throw expensesRes.error

    if (yearGigsRes.error) throw yearGigsRes.error
    if (yearInvoicesRes.error) throw yearInvoicesRes.error

    const yearGigs = yearGigsRes.data || []
    const yearInvoices = yearInvoicesRes.data || []

    const invoicedTotals = expenseTotals(
      yearInvoices.map((i) => ({ amount: i.total, currency: i.currency, amount_base: i.total_base })),
      baseCurrency,
    )
    const paidTotals = expenseTotals(
      yearInvoices
        .filter((i) => i.status === 'paid')
        .map((i) => ({ amount: i.total, currency: i.currency, amount_base: i.total_base })),
      baseCurrency,
    )
    const feeTotals = expenseTotals(
      yearGigs.map((g) => ({ amount: g.fee ?? 0, currency: g.currency, amount_base: g.fee_base })),
      baseCurrency,
    )
    // Retain legacy scalar fields only when all amounts are comparable in base currency.
    const scalar = (totals: ReturnType<typeof expenseTotals>) =>
      totals.length === 0
        ? 0
        : totals.every((total) => total.currency === baseCurrency)
          ? totals.reduce((sum, total) => sum + total.amount, 0)
          : null
    const stats = {
      year: now.getUTCFullYear(),
      base_currency: baseCurrency,
      total_gigs: yearGigs.length,
      total_invoiced: scalar(invoicedTotals),
      total_paid: scalar(paidTotals),
      total_fees: scalar(feeTotals),
      invoiced_totals: invoicedTotals,
      paid_totals: paidTotals,
      fee_totals: feeTotals,
    }

    return apiSuccess({
      upcoming_gigs: gigsRes.data || [],
      unpaid_invoices: invoicesRes.data || [],
      recent_expenses: expensesRes.data || [],
      stats,
      generated_at: now.toISOString(),
    })
  } catch (error) {
    console.error('[API v1] Summary error:', error)
    return apiError('Failed to fetch summary', 500)
  }
}
