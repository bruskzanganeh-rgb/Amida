import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

import { deletionFile } from '@/lib/account-deletion-files'

function extractFilePath(attachmentUrl: string, invoiceId: string): string | null {
  try {
    const file = deletionFile({ bucket: 'expenses', value: attachmentUrl }, process.env.NEXT_PUBLIC_SUPABASE_URL!)
    if (!file) return null
    const [bucketFolder, group, item, filename, ...extra] = file.path.split('/')
    if (bucketFolder !== 'invoices' || extra.length) return null
    if (group === 'originals') {
      return item === invoiceId && filename && /^[a-zA-Z0-9._-]+$/.test(filename) ? file.path : null
    }
    // Older imports used invoices/year/filename or the invoice's own original.pdf.
    if (filename || !item) return null
    return /^\d{4}$/.test(group) || (group === invoiceId && item === 'original.pdf') ? file.path : null
  } catch {
    return null
  }
}

// GET - Hämta signerad URL för original-PDF
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const serviceSupabase = createAdminClient()

    const { id } = await params

    // Hämta faktura - verifiera ägarskap
    const { data: invoice, error: fetchError } = await supabase
      .from('invoices')
      .select('original_pdf_url')
      .eq('id', id)
      .eq('user_id', user.id)
      .single()

    if (fetchError || !invoice) {
      return NextResponse.json(
        { error: 'Invoice not found' },
        { status: 404 }
      )
    }

    if (!invoice.original_pdf_url) {
      return NextResponse.json(
        { error: 'No original PDF exists' },
        { status: 404 }
      )
    }

    const reference = invoice.original_pdf_url
    const isLegacyDocument = reference.startsWith(user.id + '/invoices/') &&
      /^[a-zA-Z0-9._-]+[.]pdf$/i.test(reference.slice(user.id.length + '/invoices/'.length))
    const filePath = isLegacyDocument ? reference : extractFilePath(reference, id)
    if (!filePath) {
      return NextResponse.json(
        { error: 'Could not read file path' },
        { status: 400 }
      )
    }

    if (!filePath.startsWith('invoices/originals/')) {
      const { data: digest, error } = await supabase.rpc('legacy_original_digest', { p_invoice: id, p_path: filePath })
      if (error) throw error
      const requested = new URL(request.url).searchParams.get('version')
      const headers = { 'Cache-Control': 'private, no-store' }
      if (!digest || (requested !== null && requested !== digest)) {
        return NextResponse.json({ error: 'The original PDF needs verification before it can be opened.' }, { status: 409, headers })
      }
      if (requested === null) {
        return NextResponse.json({ url: `/api/invoices/${id}/original-pdf?version=${digest}` }, { headers })
      }
      const bucket = isLegacyDocument ? 'company-documents' : 'expenses'
      const file = await serviceSupabase.storage.from(bucket).download(filePath)
      if (file.error || !file.data) return NextResponse.json({ error: 'Original unavailable' }, { status: 404, headers })
      const bytes = await file.data.arrayBuffer()
      if (createHash('sha256').update(Buffer.from(bytes)).digest('hex') !== digest) {
        return NextResponse.json({ error: 'The original file has changed.' }, { status: 409, headers })
      }
      const contentType = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.data.type)
        ? file.data.type : 'application/octet-stream'
      return new NextResponse(bytes, { headers: {
        ...headers, 'Content-Type': contentType, 'Content-Security-Policy': "sandbox; default-src 'none'",
        'X-Content-Type-Options': 'nosniff',
      } })
    }

    // Skapa signerad URL (giltig i 1 timme) - needs service role for storage
    const { data: signedData, error: signError } = await serviceSupabase.storage
      .from('expenses')
      .createSignedUrl(filePath, 3600)

    if (signError || !signedData) {
      console.error('Signed URL error:', signError)
      return NextResponse.json(
        { error: 'Could not create signed URL' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      url: signedData.signedUrl,
      expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    })
  } catch (error) {
    console.error('Original PDF GET error:', error)
    return NextResponse.json(
      { error: 'An error occurred' },
      { status: 500 }
    )
  }
}
