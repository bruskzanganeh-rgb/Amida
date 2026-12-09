import { documentFilename } from '@/lib/import/document-filename'
import { NextRequest, NextResponse } from 'next/server'
import { classifyDocument, type ClassifiedDocument } from '@/lib/import/document-classifier'
import { matchClient } from '@/lib/import/client-matcher'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success } = rateLimit(`analyze:${ip}`, 30, 60_000)
  if (!success) return rateLimitResponse()

  try {
    // Validate input first — cheap, fail fast before any I/O
    const formData = await request.formData()
    const file = formData.get('file')

    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'No file attached' }, { status: 400 })
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'File is empty' }, { status: 400 })
    }

    // Validera filstorlek (max 10MB)
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'File is too large. Max 10MB.' }, { status: 400 })
    }

    // Validera filtyp
    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json({ error: `File type ${file.type} not supported. Use PDF or image.` }, { status: 400 })
    }

    // Get user's company name for context-aware classification
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    let companyName = 'Mitt företag'
    if (user) {
      const { data: member, error: membershipError } = await supabase
        .from('company_members')
        .select('company:companies(company_name)')
        .eq('user_id', user.id)
        .is('removed_at', null)
        .limit(1)
        .maybeSingle()
      if (membershipError) {
        return NextResponse.json({ error: 'Could not load company context. Please retry.' }, { status: 503 })
      }
      const company = member?.company as unknown as { company_name: string } | null
      if (company?.company_name) companyName = company.company_name
    }

    // Klassificera dokumentet med AI
    const result: ClassifiedDocument = await classifyDocument(file, companyName)

    // Om det är en faktura, kör kundmatchning
    let clientMatch = null
    if (result.type === 'invoice') {
      const invoiceData = result.data as { clientName?: string }
      if (invoiceData.clientName) {
        try {
          clientMatch = await matchClient(invoiceData.clientName)
        } catch (matchError) {
          console.error('Client match error:', matchError)
          // Fortsätt utan kundmatchning om det misslyckas
        }
      }
    }

    return NextResponse.json({
      success: true,
      filename: file.name,
      ...result,
      suggestedFilename: documentFilename(result.suggestedFilename, file.name),
      clientMatch,
    })
  } catch (error) {
    console.error('Analyze error:', error)
    return NextResponse.json({ error: 'Could not analyze file' }, { status: 500 })
  }
}
