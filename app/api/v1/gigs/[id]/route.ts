import { NextRequest } from 'next/server'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { apiSuccess, apiError, apiValidationError } from '@/lib/api-response'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { createGigSchema } from '@/lib/schemas/gig'

type Params = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'read:gigs')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const { id } = await params
    const supabase = createAdminClient()

    const { data, error } = await supabase
      .from('gigs')
      .select(
        `
        *,
        client:clients(id, name, email, org_number),
        gig_type:gig_types(id, name, vat_rate),
        position:positions(id, name),
        gig_dates(date),
        gig_attachments(id, file_name, category)
      `,
      )
      .eq('id', id)
      .eq('user_id', auth.userId)
      .single()

    if (error) {
      if (error.code === 'PGRST116') return apiError('Gig not found', 404)
      throw error
    }

    return apiSuccess(data)
  } catch (error) {
    console.error('[API v1] GET gig error:', error)
    return apiError('Failed to fetch gig', 500)
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'write:gigs')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const { id } = await params
    const body = await request.json()
    const parsed = createGigSchema.partial().safeParse(body)
    if (!parsed.success) {
      return apiValidationError(parsed.error.flatten().fieldErrors as Record<string, string[]>)
    }

    const supabase = createAdminClient()
    const { dates, ...updateData } = parsed.data

    const { data, error } = await supabase.rpc('update_api_gig_with_dates', {
      p_user_id: auth.userId, p_id: id, p_gig: updateData, p_dates: dates,
    })
    if (error?.code === 'P0002') return apiError('Gig not found', 404)
    if (error?.code === '42501') return apiError('Active membership and same-company references required', 403)
    if (error && ['22007', '22008', '22023', '22P02', '23505'].includes(error.code)) {
      return apiError('Invalid gig fields or dates', 400)
    }
    if (error) throw error
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.id !== id) {
      throw new Error('Updated gig was not confirmed')
    }

    return apiSuccess(data)
  } catch (error) {
    console.error('[API v1] PATCH gig error:', error)
    return apiError('Failed to update gig', 500)
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const authHeader = request.headers.get('authorization')
  const keyId = authHeader?.substring(7, 23) || 'anon'
  if (!rateLimit(`apiv1:${keyId}`, 60, 60_000).success) return rateLimitResponse()

  const auth = await validateApiKey(authHeader)
  if (!auth.success) return apiError(auth.error, auth.status)

  const scopeCheck = requireScope(auth.scopes, 'write:gigs')
  if (!scopeCheck.success) return apiError(scopeCheck.error, scopeCheck.status)

  try {
    const { id } = await params
    const supabase = createAdminClient()

    // Delete once, scoped to the authenticated key owner. The database cascades
    // gig_dates in the same transaction, so a rejected parent deletion keeps dates.
    const { data: deleted, error } = await supabase
      .from('gigs')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.userId)
      .select('id')
      .maybeSingle()

    if (error) throw error
    if (!deleted || deleted.id !== id) return apiError('Gig not found', 404)

    return apiSuccess({ deleted: true })
  } catch (error) {
    console.error('[API v1] DELETE gig error:', error)
    return apiError('Failed to delete gig', 500)
  }
}
