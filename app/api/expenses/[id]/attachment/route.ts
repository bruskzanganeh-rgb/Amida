import { confirmReceiptReplacement } from '@/lib/expenses/confirm-receipt-replacement'
import { runAccountExternalOperation } from '@/lib/account-external-operation'
import { retryReceiptCleanup } from '@/lib/expenses/retry-receipt-cleanup'
import { retireReceiptFile } from '@/lib/expenses/retire-receipt-file'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkStorageQuota } from '@/lib/usage'
import { yearFromDateString } from '@/lib/dates'
import { isValidReceiptFile } from '@/lib/upload/file-validation'

import { deletionFile } from '@/lib/account-deletion-files'

function extractFilePath(attachmentUrl: string): string | null {
  try {
    if (!attachmentUrl.includes('/')) return null
    return deletionFile({ bucket: 'expenses', value: attachmentUrl }, process.env.NEXT_PUBLIC_SUPABASE_URL!)?.path ?? null
  } catch {
    return null
  }
}

// GET - Hämta signerad URL för kvittobild
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    // RLS-skyddad query — säkerställer att användaren tillhör samma company
    const { data: expense, error: fetchError } = await supabase
      .from('expenses')
      .select('attachment_url')
      .eq('id', id)
      .single()

    if (fetchError || !expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 })
    }

    if (!expense.attachment_url) {
      return NextResponse.json({ error: 'No receipt image exists' }, { status: 404 })
    }

    const filePath = extractFilePath(expense.attachment_url)
    if (!filePath) {
      return NextResponse.json({ error: 'Could not read file path' }, { status: 400 })
    }

    // Sign with the same user session so storage also checks the exact object.
    const { data: signedData, error: signError } = await supabase.storage
      .from('expenses')
      .createSignedUrl(filePath, 3600)

    if (signError || !signedData) {
      console.error('Signed URL error:', signError)
      return NextResponse.json({ error: 'Could not create signed URL' }, { status: 500 })
    }

    return NextResponse.json({
      url: signedData.signedUrl,
      expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    })
  } catch (error) {
    console.error('Attachment GET error:', error)
    return NextResponse.json({ error: 'An error occurred' }, { status: 500 })
  }
}

// POST - Ladda upp ny kvittobild
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const serviceSupabase = createAdminClient()
    const formData = await request.formData()
    const file = formData.get('file') as File

    if (!file) {
      return NextResponse.json({ error: 'No file attached' }, { status: 400 })
    }

    // Validate type & size (this route previously skipped it, unlike its siblings)
    const validation = isValidReceiptFile(file)
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error || 'Invalid file' }, { status: 400 })
    }

    // Hämta befintlig expense via RLS-klienten — den scopar till användarens
    // company (utgifter är delade), så kollegors kvitton kan också hanteras.
    const { data: expense, error: fetchError } = await supabase
      .from('expenses')
      .select('attachment_url, date, user_id, company_id')
      .eq('id', id)
      .single()

    if (fetchError || !expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 })
    }

    if (!expense.user_id || !expense.company_id) {
      return NextResponse.json({error: 'Could not verify receipt storage owner'}, {status: 503})
    }
    const storageOwner = expense.user_id
    const companyId = expense.company_id
    const quota = await checkStorageQuota(storageOwner, file.size)
    if (!quota.allowed) return NextResponse.json({error: 'Storage quota exceeded. Upgrade your plan for more storage.'}, {status: 403})

    // Ladda upp ny fil
    const fileExt = file.name.split('.').pop() || 'jpg'
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`
    const year = yearFromDateString(expense.date)
    const filePath = `receipts/${year}/${fileName}`

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    return await runAccountExternalOperation<NextResponse>(serviceSupabase, storageOwner, 'storage', async ({reserveStorage, recordFile, confirmReceiptUpload}) => {
    if (!(await reserveStorage(buffer.length, quota.limitBytes))) {
      return {value: NextResponse.json({error: 'Storage quota exceeded. Upgrade your plan for more storage.'}, {status:403}), confirmed:true}
    }
    await recordFile(companyId, 'expenses', filePath)
    const { error: uploadError } = await Promise.resolve(serviceSupabase.storage.from('expenses').upload(filePath, buffer, {
      contentType: file.type,
      upsert: false,
    })).catch(() => ({error:{message:'Upload response unavailable'}}))

    if (uploadError) {
      console.error('Upload error:', uploadError)
      return {value: NextResponse.json({ error: 'Could not confirm receipt upload. Check the expense before retrying.', saveUncertain:true }, { status: 502 }), confirmed:false}
    }

    // Hämta public URL
    await confirmReceiptUpload()
    const { data: urlData } = serviceSupabase.storage.from('expenses').getPublicUrl(filePath)

    // Uppdatera expense med ny attachment_url och file_size
    let update = supabase
      .from('expenses')
      .update({ attachment_url: urlData.publicUrl, file_size: buffer.length })
      .eq('id', id)

    // Do not overwrite another replacement/detach that happened during upload.
    update = expense.attachment_url === null
      ? update.is('attachment_url', null)
      : update.eq('attachment_url', expense.attachment_url)
    const { data: updatedExpense, error: updateError } = await Promise.resolve(update.select('id').single()).catch(() => ({data:null,error:{message:'Save response unavailable'}}))

    if ((updateError || !updatedExpense) && !(await confirmReceiptReplacement(serviceSupabase, {expenseId:id,userId:storageOwner,companyId,url:urlData.publicUrl,bytes:buffer.length}))) {
      console.error('Update error:', updateError)
      return {value: NextResponse.json({ error: 'Could not confirm receipt replacement. Check the expense before retrying.', saveUncertain:true }, { status: 503 }), confirmed:false}
    }

    const cleanup = await retireReceiptFile(serviceSupabase, expense.attachment_url, process.env.NEXT_PUBLIC_SUPABASE_URL!)
    await retryReceiptCleanup(serviceSupabase, user.id, process.env.NEXT_PUBLIC_SUPABASE_URL!, expense.attachment_url)

    // Returnera signerad URL för visning
    const { data: signedData } = await Promise.resolve(serviceSupabase.storage.from('expenses').createSignedUrl(filePath, 3600)).catch(() => ({data:null}))

    return {value: NextResponse.json({
      success: true,
      url: signedData?.signedUrl || urlData.publicUrl,
      cleanupPending: cleanup === 'pending',
    }), confirmed:true}
    })
  } catch (error) {
    console.error('Attachment POST error:', error)
    return NextResponse.json({ error: 'An error occurred' }, { status: 500 })
  }
}

// DELETE - Ta bort kvittobild
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const serviceSupabase = createAdminClient()

    // Hämta expense via RLS-klienten — scopar till användarens company så
    // kollegors kvitton kan också hanteras (utgifter är delade).
    const { data: expense, error: fetchError } = await supabase
      .from('expenses')
      .select('attachment_url')
      .eq('id', id)
      .single()

    if (fetchError || !expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 })
    }

    if (!expense.attachment_url) {
      return NextResponse.json({ error: 'No receipt image to delete' }, { status: 404 })
    }

    // Uppdatera expense - ta bort attachment_url
    const { data: updatedExpense, error: updateError } = await supabase.from('expenses')
      .update({ attachment_url: null, file_size: null }).eq('id', id)
      .eq('attachment_url', expense.attachment_url).select('id').single()

    if (updateError || !updatedExpense) {
      console.error('Update error:', updateError)
      return NextResponse.json({ error: 'Could not update expense' }, { status: 500 })
    }

    const cleanup = await retireReceiptFile(serviceSupabase, expense.attachment_url, process.env.NEXT_PUBLIC_SUPABASE_URL!)
    await retryReceiptCleanup(serviceSupabase, user.id, process.env.NEXT_PUBLIC_SUPABASE_URL!, expense.attachment_url)

    return NextResponse.json({ success: true, cleanupPending: cleanup === 'pending' })
  } catch (error) {
    console.error('Attachment DELETE error:', error)
    return NextResponse.json({ error: 'An error occurred' }, { status: 500 })
  }
}
