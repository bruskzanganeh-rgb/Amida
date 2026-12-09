import { NextRequest } from 'next/server'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { apiSuccess, apiError, apiValidationError } from '@/lib/api-response'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { createGigSchema } from '@/lib/schemas/gig'
import type { Database } from '@/lib/types/supabase'

type GigStatus = Database['public']['Enums']['gig_status']

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'read:gigs')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const { searchParams } = request.nextUrl
    const status = searchParams.get('status')
    const clientId = searchParams.get('client_id')
    const dateFrom = searchParams.get('date_from')
    const dateTo = searchParams.get('date_to')
    const limit = Math.min(parseInt(searchParams.get('limit') || '100'), 500)
    const offset = parseInt(searchParams.get('offset') || '0')

    const supabase = createAdminClient()
    let query = supabase
      .from('gigs')
      .select(
        `
        *,
        client:clients(id, name),
        gig_type:gig_types(id, name),
        position:positions(id, name),
        gig_dates(date)
      `,
        { count: 'exact' },
      )
      .eq('user_id', auth.userId)
      .neq('status', 'draft')

    if (status) query = query.eq('status', status as GigStatus)
    if (clientId) query = query.eq('client_id', clientId)
    if (dateFrom) query = query.gte('date', dateFrom)
    if (dateTo) query = query.lte('date', dateTo)

    query = query.order('date', { ascending: false }).range(offset, offset + limit - 1)

    const { data, error, count } = await query

    if (error) throw error

    return apiSuccess({
      gigs: data || [],
      pagination: { total: count || 0, limit, offset, has_more: (count || 0) > offset + limit },
    })
  } catch (error) {
    console.error('[API v1] GET gigs error:', error)
    return apiError('Failed to fetch gigs', 500)
  }
}

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'write:gigs')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const body = await request.json()
    const parsed = createGigSchema.safeParse(body)
    if (!parsed.success) {
      return apiValidationError(parsed.error.flatten().fieldErrors as Record<string, string[]>)
    }

    const supabase = createAdminClient()
    const { dates, ...gigData } = parsed.data

    const { data: fullGig, error } = await supabase.rpc('create_api_gig_with_dates', {
      p_user_id: auth.userId,
      p_gig: gigData,
      p_dates: dates,
    })
    if (error) {
      if (error.code === '42501') return apiError('Active membership and same-company references required', 403)
      if (['22007', '22008', '22023', '22P02', '23505'].includes(error.code)) return apiError('Invalid gig fields or dates', 400)
      throw error
    }
    if (!fullGig || typeof fullGig !== 'object' || Array.isArray(fullGig) || typeof fullGig.id !== 'string' || !fullGig.id) {
      throw new Error('Gig creation was not confirmed')
    }

    return apiSuccess(fullGig, 201)
  } catch (error) {
    console.error('[API v1] POST gig error:', error)
    return apiError('Failed to create gig', 500)
  }
}
