import { randomUUID } from 'node:crypto'
import { runAccountExternalOperation } from '@/lib/account-external-operation'
import { belongsToGigFolder } from '@/lib/upload/gig-attachment-path'
import { NextRequest } from 'next/server'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { apiSuccess, apiError } from '@/lib/api-response'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { MAX_FILE_SIZE } from '@/lib/upload/file-validation'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkStorageQuota } from '@/lib/usage'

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

    // Verify gig ownership
    const { data: gig, error: gigError } = await supabase
      .from('gigs')
      .select('id')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .single()

    if (gigError || !gig) return apiError('Gig not found', 404)

    const scope = { p_user: auth.userId, p_gig: gig.id }
    const membership = await supabase.rpc('authorize_api_gig_file', scope)
    if (membership.error) throw membership.error
    if (!membership.data) return apiError('Gig not found', 404)

    const { data: attachments, error } = await supabase
      .from('gig_attachments')
      .select('id, file_name, file_size, file_type, category, uploaded_at, file_path')
      .eq('gig_id', id)
      .eq('user_id', auth.userId)
      .order('uploaded_at', { ascending: false })

    if (error) throw error

    // Generate signed URLs for each attachment
    const withUrls = await Promise.all(
      (attachments || []).map(async (att) => {
        const access = await supabase.rpc('may_read_api_gig_file', { ...scope, p_attachment: att.id, p_path: att.file_path })
        if (access.error) throw access.error
        const signed = access.data && belongsToGigFolder(att.file_path, gig.id)
          ? await supabase.storage.from('gig-attachments').createSignedUrl(att.file_path, 3600)
          : null

        return {
          id: att.id,
          file_name: att.file_name,
          file_size: att.file_size,
          file_type: att.file_type,
          category: att.category,
          uploaded_at: att.uploaded_at,
          url: signed?.data?.signedUrl || null,
        }
      })
    )

    return apiSuccess(withUrls)
  } catch (error) {
    console.error('[API v1] GET gig attachments error:', error)
    return apiError('Failed to fetch attachments', 500)
  }
}

export async function POST(request: NextRequest, { params }: Params) {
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

    let fileBuffer: Buffer
    let fileName: string
    let category = 'gig_info'

    const contentType = request.headers.get('content-type') || ''

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData()
      const file = formData.get('file') as File | null
      category = (formData.get('category') as string) || 'gig_info'

      if (!file) return apiError('No file uploaded. Send multipart/form-data with field "file".', 400)

      if (file.type !== 'application/pdf') {
        return apiError('Only PDF files are allowed for gig attachments.', 400)
      }

      if (file.size > MAX_FILE_SIZE) return apiError('File too large. Max 10 MB.', 400)

      fileBuffer = Buffer.from(await file.arrayBuffer())
      fileName = file.name
    } else {
      const rawType = contentType.split(';')[0].trim()
      if (rawType !== 'application/pdf') {
        return apiError('Only PDF files are allowed for gig attachments. Use Content-Type: application/pdf or multipart/form-data.', 400)
      }

      const arrayBuffer = await request.arrayBuffer()
      if (arrayBuffer.byteLength === 0) return apiError('Empty request body.', 400)
      if (arrayBuffer.byteLength > MAX_FILE_SIZE) return apiError('File too large. Max 10 MB.', 400)

      fileBuffer = Buffer.from(arrayBuffer)
      fileName = 'attachment.pdf'

      // Check for category in query params for raw uploads
      const url = new URL(request.url)
      category = url.searchParams.get('category') || 'gig_info'
    }

    if (!['gig_info', 'invoice_doc'].includes(category)) {
      return apiError('Invalid category. Use "gig_info" or "invoice_doc".', 400)
    }

    // Check storage quota
    const quota = await checkStorageQuota(auth.userId, fileBuffer.byteLength)
    if (!quota.allowed) {
      return apiError('Storage quota exceeded. Upgrade your plan for more storage.', 403)
    }

    // Verify gig ownership
    const { data: gig, error: gigError } = await supabase
      .from('gigs')
      .select('id, company_id')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .single()

    if (gigError || !gig) return apiError('Gig not found', 404)

    // Upload file
    const sanitizedName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_')
    const filePath = `${id}/${randomUUID()}-${sanitizedName}`

    if (!gig.company_id) return apiError('Gig company unavailable', 409)
    const companyId = gig.company_id
    return await runAccountExternalOperation<Response>(supabase, auth.userId, 'storage', async ({ reserveStorage, recordFile }) => {
      if (!(await reserveStorage(fileBuffer.length, quota.limitBytes))) {
        return { value: apiError('Storage quota exceeded', 403), confirmed: true }
      }
      await recordFile(companyId, 'gig-attachments', filePath)
      const { error: uploadError } = await supabase.storage
        .from('gig-attachments')
        .upload(filePath, fileBuffer, { contentType: 'application/pdf' })

      if (uploadError) return { value: apiError('Could not upload file', 500), confirmed: false }

      // Save metadata
      const { data: attachment, error: insertError } = await supabase
        .from('gig_attachments')
        .insert({
          gig_id: id,
          company_id: gig.company_id,
          user_id: auth.userId,
          file_name: fileName,
          file_path: filePath,
          file_size: fileBuffer.length,
          file_type: 'application/pdf',
          category,
        })
        .select('id, file_name, file_size, file_type, category, uploaded_at')
        .single()

      if (insertError) {
        // A database rejection is final; a transport failure can hide a committed insert.
        if (/^[0-9A-Z]{5}$/.test(insertError.code)) {
          const cleanup = await supabase.storage.from('gig-attachments').remove([filePath])
          return { value: apiError('Could not save attachment metadata', 500), confirmed: !cleanup.error }
        }
        return { value: apiError('Could not save attachment metadata', 500), confirmed: false }
      }

      // Get signed URL
      const { data: signedData } = await supabase.storage
        .from('gig-attachments')
        .createSignedUrl(filePath, 3600)

      return { confirmed: true, value: apiSuccess({
        ...attachment,
        url: signedData?.signedUrl || null,
      }, 201) }
    })
  } catch (error) {
    console.error('[API v1] POST gig attachment error:', error)
    return apiError('Failed to upload attachment', 500)
  }
}
