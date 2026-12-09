import { invoiceMessageHtml } from '@/lib/invoices/email-message'
import { deliverMailRequest, findMailRequest, mailInputHash } from '@/lib/invoices/deliver-request'
import { authorizeEmailAttachments } from '@/lib/invoices/authorize-email-attachments'
import { loadEmailAttachments } from '@/lib/invoices/email-attachments'
import { getEffectiveSubscription } from '@/lib/effective-subscription'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generateInvoicePdf } from '@/lib/pdf/generator'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { checkUsageLimit } from '@/lib/usage'

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success } = rateLimit(`send-email:${ip}`, 10, 60_000)
  if (!success) return rateLimitResponse()

  let deliveryAttempted = false
  try {
    // Authenticate user
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { invoiceId, to, subject, message, attachmentUrls } = body

    if (!invoiceId || (body.resume !== true && (!to || !subject))) {
      return NextResponse.json({ error: 'invoiceId, to and subject required' }, { status: 400 })
    }

    const serviceSupabase = createAdminClient()
    // A server-generated id cannot survive a lost response from an old client.
    const requestId = body.requestId
    if (requestId === undefined || requestId === null || requestId === '')
      return NextResponse.json(
        {
          error: 'This page is out of date. Copy your message and reload Amida before sending. No email was sent.',
          code: 'CLIENT_UPDATE_REQUIRED',
          notStarted: true,
        },
        { status: 400 },
      )
    if (
      typeof requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)
    )
      return NextResponse.json(
        { error: 'Invalid request identity. No email was sent.', notStarted: true, code: 'INVALID_REQUEST_ID' },
        { status: 400 },
      )

    // Fetch invoice (RLS handles company scoping)
    const { data: invoice, error: fetchError } = await supabase
      .from('invoices')
      .select('*, client:clients(name, email, org_number, address, payment_terms, reference_person, invoice_language)')
      .eq('id', invoiceId)
      .single()

    if (fetchError || !invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }
    // Invoices imported from a PDF were sent outside Amida (e.g. via Peppol) and
    // have no lines to render; Amida must never email them or remind about them.
    if (invoice.imported_from_pdf) {
      return NextResponse.json(
        {
          error: 'This invoice was sent outside Amida and cannot be emailed from here. No email was sent.',
          notStarted: true,
          code: 'EXTERNAL_INVOICE',
        },
        { status: 409 },
      )
    }

    const previous = await findMailRequest(serviceSupabase, requestId, user.id, invoiceId, 'invoice')
    const inputHash =
      body.resume === true && previous
        ? previous.inputHash
        : mailInputHash(to, subject, message || '', attachmentUrls || [])
    if (previous) {
      if (previous.inputHash !== inputHash && body.resume !== true)
        return NextResponse.json(
          {
            error: 'An earlier email is pending. Resume it before changing the message.',
            deliveryUnknown: true,
            requestId,
          },
          { status: 409 },
        )
      deliveryAttempted = true
      const recovered = await deliverMailRequest({
        db: serviceSupabase,
        id: requestId,
        userId: user.id,
        invoiceId,
        kind: 'invoice',
        inputHash: previous.inputHash,
        payload: null,
      })
      return NextResponse.json(recovered.body, { status: recovered.status })
    }
    if (body.resume === true)
      return NextResponse.json(
        { error: 'No previous send was found. Review the email before sending.', notStarted: true },
        { status: 404 },
      )
    const { allowed, current, limit } = await checkUsageLimit(user.id, 'email_send')
    if (!allowed)
      return NextResponse.json(
        { error: `Email limit reached (${current}/${limit} this month). Upgrade to send more.` },
        { status: 403 },
      )

    // Get subscription for branding check
    const { plan: effectivePlan } = await getEffectiveSubscription(user.id)

    const isPaidPlan = effectivePlan === 'pro' || effectivePlan === 'team'

    // Fetch company info from companies table
    const { data: membership } = await supabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', user.id)
      .single()

    if (!membership) {
      return NextResponse.json({ error: 'Could not fetch company settings' }, { status: 500 })
    }

    const { data: company, error: companyError } = await supabase
      .from('companies')
      .select(
        'company_name, org_number, address, email, phone, bank_account, bankgiro, iban, bic, bank_address, vat_registration_number, late_payment_interest_text, our_reference, invoice_bcc_email',
      )
      .eq('id', membership.company_id)
      .single()

    if (companyError || !company) {
      return NextResponse.json({ error: 'Could not fetch company settings' }, { status: 500 })
    }

    // Generate PDF directly (avoid server-to-server fetch which lacks auth cookies)
    const { data: lines, error: linesError } = await supabase
      .from('invoice_lines')
      .select('description, amount, vat_rate')
      .eq('invoice_id', invoiceId)
      .order('sort_order')
    if (linesError || !Array.isArray(lines)) {
      return NextResponse.json({ error: 'Invoice lines could not be loaded. Nothing was sent.' }, { status: 503 })
    }

    const clientData = invoice.client as unknown as {
      name: string
      org_number: string | null
      address: string | null
      payment_terms: number
      reference_person: string | null
      invoice_language: string | null
    }

    const isPro = isPaidPlan

    const { data: brandingConfig } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', 'branding_name')
      .single()

    const pdfBuffer = await generateInvoicePdf({
      invoice: {
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        subtotal: invoice.subtotal,
        vat_rate: invoice.vat_rate,
        vat_amount: invoice.vat_amount,
        total: invoice.total,
        reference_person_override: invoice.reference_person_override,
        notes: invoice.notes,
        reverse_charge: invoice.reverse_charge,
        customer_vat_number: invoice.customer_vat_number,
      },
      client: clientData,
      company,
      lines: lines || undefined,
      currency: invoice.currency || 'SEK',
      showBranding: !isPro,
      locale: clientData.invoice_language || 'sv',
      brandingName: brandingConfig?.value || 'Amida',
    })

    // Build attachments
    const fileAttachments: { filename: string; content: Buffer; contentType: string }[] = [
      {
        filename: `Faktura-${invoice.invoice_number}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ]

    await authorizeEmailAttachments(supabase, invoice, attachmentUrls)
    fileAttachments.push(
      ...(await loadEmailAttachments(attachmentUrls, process.env.NEXT_PUBLIC_SUPABASE_URL, supabase)),
    )

    const htmlBody = invoiceMessageHtml(message)

    // Send via Resend (platform email)
    const { data: configRows } = await serviceSupabase
      .from('platform_config')
      .select('key, value')
      .in('key', ['resend_api_key', 'resend_from_email'])

    const config = Object.fromEntries((configRows || []).map((r) => [r.key, r.value]))

    if (!config.resend_api_key && process.env.AMIDA_LOCAL_RELEASE_TEST !== '1') {
      return NextResponse.json({ error: 'Platform email is not configured. Contact admin.' }, { status: 400 })
    }

    const fromEmail = config.resend_from_email || 'noreply@babalisk.com'
    const fromName = company.company_name || 'Amida'
    const fromAddress = `${fromName} <${fromEmail}>`

    deliveryAttempted = true
    const outcome = await deliverMailRequest({
      db: serviceSupabase,
      id: requestId,
      userId: user.id,
      invoiceId,
      kind: 'invoice',
      inputHash,
      payload: {
        from: fromAddress,
        replyTo: user.email || undefined,
        to: [to],
        bcc: company.invoice_bcc_email?.trim() || undefined,
        subject,
        text: message || '',
        html: htmlBody,
        attachments: fileAttachments.map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
          contentType: a.contentType,
        })),
      },
    })
    return NextResponse.json(outcome.body, { status: outcome.status })
  } catch (error) {
    console.error('Send email error:', error)
    if (deliveryAttempted) return NextResponse.json({ deliveryUnknown: true }, { status: 502 })
    const errorMessage = error instanceof Error ? error.message : 'Could not send email'
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
