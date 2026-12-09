import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { findDuplicateExpense, type DuplicateExpense } from '@/lib/expenses/duplicate-checker'
import { checkStorageQuota } from '@/lib/usage'
import { getRateServer, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import { receiptRequestId } from '@/lib/expenses/receipt-request-id'
import { randomUUID } from 'node:crypto'
import { recoverReceiptSave } from '@/lib/expenses/recover-receipt-save'
import { deletionFile } from '@/lib/account-deletion-files'
import { runAccountExternalOperation } from '@/lib/account-external-operation'
import { yearFromDateString } from '@/lib/dates'

export async function POST(request: NextRequest) {
  try {
    // Get authenticated user
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const serviceSupabase = createAdminClient()
    const formData = await request.formData()

    // Hämta fält
    const file = formData.get('file') as File | null
    const date = formData.get('date') as string
    const supplier = formData.get('supplier') as string
    const rawAmount = formData.get('amount')
    const amount = typeof rawAmount === 'string' && rawAmount.trim() ? Number(rawAmount) : NaN
    const currency = ((formData.get('currency') as string) || '').trim().toUpperCase() as SupportedCurrency
    const category = (formData.get('category') as string) || 'other'
    const notes = (formData.get('notes') as string) || null
    const gigId = (formData.get('gig_id') as string) || null
    const isPrivate = formData.get('is_private') === 'true'
    const forceSave = formData.get('forceSave') === 'true'

    // Validera obligatoriska fält
    if (!date || !supplier?.trim() || !Number.isFinite(amount)) {
      return NextResponse.json({ error: 'Date, supplier, and amount are required' }, { status: 400 })
    }

    if (!SUPPORTED_CURRENCIES.includes(currency) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      return NextResponse.json({ error: 'Valid currency and date are required' }, { status: 400 })
    }
    const { data: membership, error: membershipError } = await supabase.from('company_members')
      .select('company_id').eq('user_id', user.id).is('removed_at', null).single()
    if (membershipError || !membership) return NextResponse.json({ error: 'Active company required' }, { status: 403 })
    const { data: company, error: companyError } = await supabase.from('companies')
      .select('base_currency').eq('id', membership.company_id).single()
    const baseCurrency = company?.base_currency as SupportedCurrency
    if (companyError || !SUPPORTED_CURRENCIES.includes(baseCurrency)) {
      return NextResponse.json({ error: 'Company currency could not be verified' }, { status: 503 })
    }
    const requestId = formData.get('request_id')
    if (requestId !== null && (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))) {
      return NextResponse.json({error:'Invalid receipt request identity'}, {status:400})
    }
    const fileBuffer = file ? Buffer.from(await file.arrayBuffer()) : null
    const expenseId = requestId ? receiptRequestId(requestId as string, user.id, membership.company_id,
      {date,supplier,amount,currency,category,notes,gigId,isPrivate,fileName:file?.name,fileType:file?.type},fileBuffer) : randomUUID()
    if (requestId) {
      const {data: existing, error: existingError} = await serviceSupabase.from('expenses').select('*')
        .eq('id',expenseId).eq('user_id',user.id).eq('company_id',membership.company_id).maybeSingle()
      if (existingError) return NextResponse.json({error:'Could not verify previous save; please retry.'}, {status:503})
      if (existing) {
        if (existing.attachment_url) {
          const reference = deletionFile({bucket:'expenses',value:existing.attachment_url}, process.env.NEXT_PUBLIC_SUPABASE_URL!)
          if (reference) {
            const confirmed = await serviceSupabase.rpc('confirm_saved_receipt_operation', {
              p_user_id: user.id, p_expense_id: expenseId, p_path: reference.path, p_url: existing.attachment_url,
            })
            if (confirmed.error || confirmed.data !== true) return NextResponse.json({error:'Expense is saved, but upload recovery could not be confirmed. Please retry.',saveUncertain:true,reference:expenseId}, {status:503})
          }
        }
        return NextResponse.json({success:true,expense:existing})
      }
    }
    // Never trust a browser-supplied converted total or substitute the original amount.
    let amountBase = amount
    if (currency !== baseCurrency) {
      try {
        const today = new Date().toISOString().slice(0, 10)
        const rate = await getRateServer(currency, baseCurrency, date > today ? today : date)
        if (!Number.isFinite(rate) || rate <= 0) throw new Error('Invalid rate')
        amountBase = Math.round(amount * rate * 100) / 100
        if (!Number.isFinite(amountBase)) throw new Error('Invalid converted amount')
      } catch {
        return NextResponse.json({ error: 'Currency conversion unavailable. Nothing was saved; please retry.' }, { status: 503 })
      }
    }

    // Dublettkontroll med fuzzy matching (om inte forceSave)
    if (!forceSave) {
      // Hämta alla utgifter för samma datum (bolagsscopat via RLS — utgifter delas)
      const { data: existingExpenses, error: duplicateReadError } = await supabase
        .from('expenses')
        .select('id, date, supplier, amount, category')
        .eq('date', date)

      if (duplicateReadError) {
        return NextResponse.json({ error: 'Could not check for duplicate expenses. Nothing was saved; please retry.' }, { status: 503 })
      }

      if (existingExpenses && existingExpenses.length > 0) {
        const duplicateResult = findDuplicateExpense({ date, supplier, amount },
          (existingExpenses as DuplicateExpense[]).filter(expense => expense.id !== expenseId))

        if (duplicateResult.isDuplicate && duplicateResult.existingExpense) {
          const existing = duplicateResult.existingExpense
          return NextResponse.json({
            isDuplicate: true,
            existingExpense: existing,
            matchType: duplicateResult.matchType,
            message: `A similar expense already exists: ${existing.supplier} - ${existing.amount} (${existing.date})`,
          })
        }
      }
    }

    const saveExpense = async (recordFile?: (companyId: string, bucket: string, path: string) => Promise<void>, reserveStorage?: (bytes: number, limit: number) => Promise<boolean>, confirmReceiptUpload?: () => Promise<void>) => {
      let uploadedPath: string | null = null
      let attachmentUrl: string | null = null
      let fileSize: number | null = null

      // Ladda upp fil till Supabase Storage om den finns
      if (file) {
        // Check storage quota
        const quota = await checkStorageQuota(user.id, file.size)
        if (!quota.allowed || !(await reserveStorage!(file.size, quota.limitBytes))) {
          return { value: NextResponse.json(
            { error: 'Storage quota exceeded. Upgrade your plan for more storage.' },
            { status: 403 },
          ), confirmed: true }
        }

        const fileExt = file.name.split('.').pop() || 'jpg'
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`
        const filePath = `receipts/${yearFromDateString(date)}/${fileName}`

        await recordFile!(membership.company_id, 'expenses', filePath)
        const buffer = fileBuffer!

        const { error: uploadError } = await Promise.resolve(serviceSupabase.storage.from('expenses').upload(filePath, buffer, {
          contentType: file.type,
          upsert: false,
        })).catch(() => ({error: {message: 'Upload response unavailable'}}))

        if (uploadError) {
          console.error('Upload error:', uploadError)
          return { value: NextResponse.json({ error: 'Could not confirm receipt upload. Check your expenses before retrying.', saveUncertain: true, reference: expenseId }, { status: 502 }), confirmed: false }
        } else {
          uploadedPath = filePath
          // Hämta public URL
          await confirmReceiptUpload!()
        const { data: urlData } = serviceSupabase.storage.from('expenses').getPublicUrl(filePath)

          attachmentUrl = urlData.publicUrl
          fileSize = buffer.length
        }
      }

      // Skapa utgift i databasen
      const { data: expense, error: insertError } = await Promise.resolve(supabase
        .from('expenses')
        .insert({
          id: expenseId,
          date,
          supplier,
          amount,
          currency,
          amount_base: amountBase,
          company_id: membership.company_id,
          category,
          notes,
          attachment_url: attachmentUrl,
          file_size: fileSize,
          gig_id: gigId,
          is_private: isPrivate,
          user_id: user.id,
        })
        .select()
        .single())
        .catch(() => ({data: null, error: {code: 'TRANSPORT_ERROR'}}))

      if (insertError || !expense) {
        const recovery = await recoverReceiptSave(serviceSupabase,
          {expenseId, userId:user.id, companyId:membership.company_id}, uploadedPath, insertError, attachmentUrl)
        if (recovery.expense) return {value: NextResponse.json({success:true, expense:recovery.expense}), confirmed: recovery.cleanup === 'removed' || recovery.expense.attachment_url === attachmentUrl}
        return {value: NextResponse.json({
          error: recovery.cleanup === 'removed'
            ? 'Could not save expense. The upload was removed; please try again.'
            : 'Could not confirm expense saving. Check your expenses before retrying.',
          saveUncertain: recovery.cleanup !== 'removed',
          reference: expenseId,
        }, { status: 503 }), confirmed: recovery.cleanup === 'removed'}
      }

      return {value: NextResponse.json({
        success: true,
        expense,
      }), confirmed: true }
    }
    if (!file) return (await saveExpense()).value
    return await runAccountExternalOperation<NextResponse>(serviceSupabase, user.id, 'storage', async ({recordFile, reserveStorage, confirmReceiptUpload}) => saveExpense(recordFile, reserveStorage, confirmReceiptUpload))
  } catch (error) {
    console.error('Create expense error:', error)
    return NextResponse.json({ error: 'Could not create expense' }, { status: 500 })
  }
}
