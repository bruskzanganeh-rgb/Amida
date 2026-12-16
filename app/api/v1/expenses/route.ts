import { NextRequest } from 'next/server'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { apiSuccess, apiError, apiValidationError } from '@/lib/api-response'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { z } from 'zod'
import { EXPENSE_CATEGORIES } from '@/lib/expenses/categories'
import { getRateServer, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'

const createExpenseSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
      const parsed = new Date(value + 'T12:00:00Z')
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    }, 'Invalid date'),
  supplier: z.string().min(1),
  // Negative amounts are refunds and credit notes.
  amount: z.number().finite(),
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  notes: z.string().nullable().optional(),
  gig_id: z.string().uuid().nullable().optional(),
})

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'read:expenses')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const { searchParams } = request.nextUrl
    const category = searchParams.get('category')
    const dateFrom = searchParams.get('date_from')
    const dateTo = searchParams.get('date_to')
    const limit = Math.min(parseInt(searchParams.get('limit') || '100'), 500)
    const offset = parseInt(searchParams.get('offset') || '0')

    const supabase = createAdminClient()
    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', auth.userId)
      .is('removed_at', null)
      .maybeSingle()
    if (membershipError) return apiError('Unable to verify company membership', 503)
    if (!membership?.company_id) return apiError('Active company membership required', 403)
    const { data: company, error: companyError } = await supabase
      .from('companies')
      .select('gig_visibility')
      .eq('id', membership.company_id)
      .single()
    if (companyError || !company) return apiError('Unable to verify company', 503)
    let query = supabase
      .from('expenses')
      .select('*', { count: 'exact' })
      .eq('company_id', membership.company_id)
      .eq('user_id', auth.userId)

    if (category) query = query.eq('category', category)
    if (dateFrom) query = query.gte('date', dateFrom)
    if (dateTo) query = query.lte('date', dateTo)

    query = query.order('date', { ascending: false }).range(offset, offset + limit - 1)

    const { data, error, count } = await query
    if (error) throw error

    // Resolve linked details with the same visibility rule as the app's RLS.
    // Legacy links must not expose another company's or a colleague's private gig.
    const gigIds = [...new Set((data || []).flatMap((expense) => (expense.gig_id ? [expense.gig_id] : [])))]
    let gigs: { id: string; project_name: string | null; date: string }[] = []
    if (gigIds.length) {
      let linked = supabase
        .from('gigs')
        .select('id, project_name, date')
        .in('id', gigIds)
        .eq('company_id', membership.company_id)
      if (company.gig_visibility !== 'shared') linked = linked.eq('user_id', auth.userId)
      const result = await linked
      if (result.error) throw result.error
      gigs = result.data || []
    }
    const visibleGigs = new Map(gigs.map((gig) => [gig.id, gig]))
    return apiSuccess({
      expenses: (data || []).map((expense) => ({
        ...expense,
        gig: expense.gig_id ? visibleGigs.get(expense.gig_id) || null : null,
      })),
      pagination: { total: count || 0, limit, offset, has_more: (count || 0) > offset + limit },
    })
  } catch (error) {
    console.error('[API v1] GET expenses error:', error)
    return apiError('Failed to fetch expenses', 500)
  }
}

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'write:expenses')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const body = await request.json()
    const parsed = createExpenseSchema.safeParse(body)
    if (!parsed.success) {
      return apiValidationError(parsed.error.flatten().fieldErrors as Record<string, string[]>)
    }

    const supabase = createAdminClient()

    // Admin writes bypass RLS: resolve exactly one active company explicitly.
    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', auth.userId)
      .is('removed_at', null)
      .maybeSingle()
    if (membershipError) return apiError('Unable to verify company membership', 503)
    if (!membership?.company_id) return apiError('Active company membership required', 403)
    const { data: company, error: companyError } = await supabase
      .from('companies')
      .select('base_currency, gig_visibility')
      .eq('id', membership.company_id)
      .single()
    if (
      companyError ||
      !company ||
      !company.base_currency ||
      !SUPPORTED_CURRENCIES.includes(company.base_currency as SupportedCurrency)
    ) {
      return apiError('Unable to verify company currency', 503)
    }
    const baseCurrency = company.base_currency
    if (parsed.data.gig_id) {
      let gigQuery = supabase
        .from('gigs')
        .select('id')
        .eq('id', parsed.data.gig_id)
        .eq('company_id', membership.company_id)
      if (company.gig_visibility !== 'shared') gigQuery = gigQuery.eq('user_id', auth.userId)
      const { data: gig, error: gigError } = await gigQuery.maybeSingle()
      if (gigError) return apiError('Unable to verify linked gig', 503)
      if (!gig) return apiError('Linked gig unavailable', 404)
    }
    const currency = parsed.data.currency || baseCurrency
    let amount_base = parsed.data.amount
    if (currency !== baseCurrency) {
      try {
        const rate = await getRateServer(
          currency as SupportedCurrency,
          baseCurrency as SupportedCurrency,
          parsed.data.date.slice(0, 10),
        )
        if (!Number.isFinite(rate) || rate <= 0) throw new Error('Invalid conversion rate')
        amount_base = Math.round(parsed.data.amount * rate * 100) / 100
        if (!Number.isFinite(amount_base)) throw new Error('Invalid converted amount')
      } catch {
        return apiError('Currency conversion unavailable. Nothing was saved; please retry.', 503)
      }
    }

    const { data, error } = await supabase
      .from('expenses')
      .insert({ ...parsed.data, currency, amount_base, company_id: membership.company_id, user_id: auth.userId })
      .select()
      .single()

    if (error) throw error

    return apiSuccess(data, 201)
  } catch (error) {
    console.error('[API v1] POST expense error:', error)
    return apiError('Failed to create expense', 500)
  }
}
