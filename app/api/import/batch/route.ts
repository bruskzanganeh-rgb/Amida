import { ALLOWED_RECEIPT_TYPES, MAX_FILE_SIZE } from '@/lib/upload/file-validation'
import { importRetryIdentity } from '@/lib/import/retry-identity'
import { readImportHistory } from '@/lib/import/read-history'
import { reviewedImportError } from '@/lib/import/validate-reviewed-data'
import { randomUUID } from 'node:crypto'
import { checkStorageQuota } from '@/lib/usage'
import { runAccountExternalOperation } from '@/lib/account-external-operation'
import { confirmReceiptReplacement } from '@/lib/expenses/confirm-receipt-replacement'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRateServer, type SupportedCurrency } from '@/lib/currency/exchange'
import { getUserTimeZone } from '@/lib/company-timezone'
import { todayInTimeZone } from '@/lib/dates'

/** Rate from `currency` to the company's base currency on `date` (today for future dates). */
async function rateToBase(currency: string, baseCurrency: string, date: string | null): Promise<number> {
  if (currency === baseCurrency) return 1
  try {
    const today = new Date().toISOString().split('T')[0]
    const rateDate = !date || date > today ? today : date
    const rate = await getRateServer(currency as SupportedCurrency, baseCurrency as SupportedCurrency, rateDate)
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('bad rate')
    return rate
  } catch {
    throw new Error('Currency conversion unavailable. This invoice was not saved; please retry.')
  }
}

/** Convert amount to the company's base currency. For future dates, uses today's rate. */
async function toBase(amount: number, currency: string, baseCurrency: string, date: string | null): Promise<number> {
  if (currency === baseCurrency) return amount
  try {
    // Use expense date or today — Frankfurter only has historical rates,
    // so clamp to today if the date is in the future
    const today = new Date().toISOString().split('T')[0]
    const rateDate = !date || date > today ? today : date
    const rate = await getRateServer(currency as SupportedCurrency, baseCurrency as SupportedCurrency, rateDate)
    return Math.round(amount * rate * 100) / 100
  } catch {
    throw new Error('Currency conversion unavailable. This expense was not saved; please retry.')
  }
}

type DocumentData = {
  category: string
  description: string
  documentDate: string | null
}

type FileMetadata = {
  id: string
  type: 'expense' | 'invoice' | 'document'
  data: ExpenseData | InvoiceData | DocumentData
  suggestedFilename: string
}

type ExpenseData = {
  date: string | null
  supplier: string
  subtotal: number
  vatRate: number
  vatAmount: number
  total: number
  currency: string
  category: string
  notes?: string
}

type InvoiceData = {
  invoiceNumber: number
  clientName: string
  invoiceDate: string
  dueDate: string
  subtotal: number
  vatRate: number
  vatAmount: number
  total: number
  selectedClientId?: string | null // null = skapa ny, undefined = använd matchning
  // Invoices sent outside Amida: 'sent' keeps them unpaid. Omitted = 'paid' (historical import).
  status?: 'sent' | 'paid'
  // Currency read from the invoice; omitted = the company's base currency.
  currency?: string
  // Gigs this invoice bills; linked in the same transaction as the import.
  gigIds?: string[]
}

type ImportResult = {
  fileId: string
  success: boolean
  type: 'expense' | 'invoice' | 'document'
  id?: string
  filename: string
  error?: string
  skippedAsDuplicate?: boolean
  existingExpense?: {
    id: string
    date: string
    supplier: string
    amount: number
    category: string | null
  }
  createdClient?: string // Namn på ny kund som skapades
}

// Enkel klientmatchning
function matchClientByName(
  clientName: string,
  clients: Array<{ id: string; name: string }>,
): { id: string; name: string } | null {
  if (!clientName || clients.length === 0) return null

  const normalized = clientName.toLowerCase().trim()

  // Exakt match
  const exact = clients.find((c) => c.name.toLowerCase() === normalized)
  if (exact) return exact

  // Partiell match
  const partial = clients.find(
    (c) => c.name.toLowerCase().includes(normalized) || normalized.includes(c.name.toLowerCase()),
  )
  if (partial) return partial

  return null
}

// Sanitera filnamn för storage
function sanitizeStorageFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .substring(0, 100)
}

export async function POST(request: NextRequest) {
  try {
    // Authenticate user
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const serviceSupabase = createAdminClient()
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json({ error: 'Import files could not be read. Nothing was imported.' }, { status: 400 })
    }
    const metadataJson = formData.get('metadata')
    const skipDuplicates = formData.get('skipDuplicates') === 'true'
    if (typeof metadataJson !== 'string' || !metadataJson) {
      return NextResponse.json({ error: 'Import details are required. Nothing was imported.' }, { status: 400 })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(metadataJson)
    } catch {
      return NextResponse.json({ error: 'Import details could not be read. Nothing was imported.' }, { status: 400 })
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return NextResponse.json({ error: 'Choose at least one file to import. Nothing was imported.' }, { status: 400 })
    }
    const ids = new Set<string>()
    for (const entry of parsed) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        typeof entry.id !== 'string' ||
        !entry.id.trim() ||
        ids.has(entry.id) ||
        !['expense', 'invoice', 'document'].includes(entry.type) ||
        typeof entry.suggestedFilename !== 'string' ||
        !entry.data ||
        typeof entry.data !== 'object' ||
        Array.isArray(entry.data)
      ) {
        return NextResponse.json(
          { error: 'Each file needs unique import details and a supported document type. Nothing was imported.' },
          { status: 400 },
        )
      }
      ids.add(entry.id)
      const part = formData.get(`file_${entry.id}`)
      if (part !== null && (typeof part === 'string' || typeof part.arrayBuffer !== 'function')) {
        return NextResponse.json(
          { error: 'An attached file could not be read. Nothing was imported.' },
          { status: 400 },
        )
      }
      if (part && typeof part !== 'string') {
        if (part.size > MAX_FILE_SIZE)
          return NextResponse.json({ error: 'A file exceeds 10MB. Nothing was imported.' }, { status: 413 })
        if (part.size === 0 || !ALLOWED_RECEIPT_TYPES.includes(part.type as (typeof ALLOWED_RECEIPT_TYPES)[number]))
          return NextResponse.json(
            { error: 'Use a non-empty PDF or supported image. Nothing was imported.' },
            { status: 400 },
          )
      }
    }
    const metadata = parsed as FileMetadata[]

    const validationErrors = new Map(metadata.map((item) => [item.id, reviewedImportError(item.type, item.data)]))

    // Batch import started

    // Hämta klienter för matching (scoped to user)
    const { data: clients, error: clientsError } = await readImportHistory(() =>
      supabase.from('clients').select('id, name').eq('user_id', user.id),
    )

    // Hämta befintliga utgifter för dublettkontroll (scoped to user)
    const expenseMetadata = metadata.filter((m) => m.type === 'expense' && !validationErrors.get(m.id))
    const expenseDates = [
      ...new Set(expenseMetadata.map((m) => (m.data as ExpenseData).date).filter((d): d is string => Boolean(d))),
    ]

    const { data: existingExpenses, error: existingExpensesError } = await readImportHistory(() =>
      supabase
        .from('expenses')
        .select('id, date, supplier, amount, category, file_size')
        .eq('user_id', user.id)
        .in('date', expenseDates.length > 0 ? expenseDates : ['1900-01-01']),
    )

    // Hämta alla expense file_sizes för filnamn+storlek kontroll
    const { data: allExpenseFiles, error: allExpenseFilesError } = await readImportHistory(() =>
      supabase.from('expenses').select('id, file_size').eq('user_id', user.id).not('attachment_url', 'is', null),
    )

    // Hämta befintliga fakturor för dublettkontroll
    const { data: existingInvoices, error: existingInvoicesError } = await readImportHistory(() =>
      supabase
        .from('invoices')
        .select('id, invoice_number, invoice_date, total, client:clients(name)')
        .eq('user_id', user.id),
    )

    // Hämta befintliga dokument för dublettkontroll (filename + file_size)
    const { data: existingDocuments, error: existingDocumentsError } = await readImportHistory(() =>
      supabase.from('company_documents').select('id, file_name, file_size'),
    )

    if (
      [clientsError, existingExpensesError, allExpenseFilesError, existingInvoicesError, existingDocumentsError].some(
        Boolean,
      ) ||
      ![clients, existingExpenses, allExpenseFiles, existingInvoices, existingDocuments].every(Array.isArray)
    ) {
      return NextResponse.json(
        { error: 'Existing import data could not be loaded. Nothing was imported; please retry.' },
        { status: 503 },
      )
    }

    // Build a set of known file sizes for quick duplicate-by-file check
    const knownFileSizes = new Set<number>()
    for (const e of allExpenseFiles || []) if (e.file_size) knownFileSizes.add(e.file_size)

    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', user.id)
      .is('removed_at', null)
      .limit(1)
      .single()
    if (membershipError || !membership?.company_id) {
      return NextResponse.json(
        { error: 'Active company could not be confirmed. Nothing was imported; please retry.' },
        { status: 503 },
      )
    }
    const companyId = membership.company_id
    const { data: companyRow, error: companyError } = await supabase
      .from('companies')
      .select('base_currency')
      .eq('id', companyId)
      .single()
    if (companyError || !companyRow?.base_currency) {
      return NextResponse.json(
        { error: 'Company currency could not be loaded. Nothing was imported; please retry.' },
        { status: 503 },
      )
    }
    const baseCurrency = companyRow.base_currency

    // Local "today" in the user's timezone, used as a fallback date for
    // imported rows that lack one (server runs in UTC, which can be a day off).
    const todayLocal = todayInTimeZone(await getUserTimeZone(user.id))

    const results: ImportResult[] = []

    for (const fileMeta of metadata) {
      const validationError = validationErrors.get(fileMeta.id)
      if (validationError) {
        results.push({
          fileId: fileMeta.id,
          success: false,
          type: fileMeta.type,
          filename: fileMeta.suggestedFilename,
          error: validationError,
        })
        continue
      }
      const file = formData.get(`file_${fileMeta.id}`) as File | null

      if (!file) {
        results.push({
          fileId: fileMeta.id,
          success: false,
          type: fileMeta.type,
          filename: fileMeta.suggestedFilename,
          error: 'File missing',
        })
        continue
      }

      const identity = importRetryIdentity(
        user.id,
        companyId || '',
        fileMeta.id,
        fileMeta.type,
        { data: fileMeta.data, filename: file.name, mime: file.type, suggestedFilename: fileMeta.suggestedFilename },
        new Uint8Array(await file.arrayBuffer()),
      )
      const retryTable =
        fileMeta.type === 'document' ? 'company_documents' : fileMeta.type === 'expense' ? 'expenses' : 'invoices'
      const authorizeImport = async () => {
        const { error } = await serviceSupabase.rpc('authorize_import_identity', {
          p_id: identity.id,
          p_fingerprint: identity.fingerprint,
          p_user: user.id,
          p_company: companyId!,
          p_table: retryTable,
        })
        if (error) throw new Error('Could not authorize import. Please retry.')
      }
      const findCompleted = async () => {
        const existing = await supabase
          .from(retryTable)
          .select('id,import_fingerprint')
          .eq('id', identity.id)
          .eq('user_id', user.id)
          .eq('company_id', companyId!)
          .maybeSingle()
        if (existing.error) throw new Error('Could not verify previous import. Please retry.')
        if (existing.data && existing.data.import_fingerprint !== identity.fingerprint)
          throw new Error('This file was already imported with different details. Open the saved item to edit it.')
        return existing.data
      }
      const replayResult = () => ({
        fileId: fileMeta.id,
        success: true,
        type: fileMeta.type,
        id: identity.id,
        filename: fileMeta.suggestedFilename,
      })
      try {
        if (await findCompleted()) {
          results.push(replayResult())
          continue
        }
        if (fileMeta.type === 'document') {
          // Dublettkontroll för dokument (filnamn + storlek)
          const docDuplicate = existingDocuments?.find(
            (doc) => doc.file_name === file.name && doc.file_size === file.size,
          )

          if (docDuplicate && skipDuplicates) {
            results.push({
              fileId: fileMeta.id,
              success: false,
              type: 'document',
              filename: fileMeta.suggestedFilename,
              skippedAsDuplicate: true,
            })
            continue
          }

          // Importera som företagsdokument
          const docData = fileMeta.data as DocumentData
          const sanitizedName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_')
          const docStoragePath = `${user.id}/${randomUUID()}-${sanitizedName}`

          if (!companyId) throw new Error('Active company required for import')
          const doc = await runAccountExternalOperation<{ id: string } | null>(
            serviceSupabase,
            user.id,
            'storage',
            async ({ reserveStorage, recordFile, confirmDocumentUpload }) => {
              const quota = await checkStorageQuota(user.id, file.size)
              if (!quota.allowed || !(await reserveStorage(file.size, quota.limitBytes)))
                return { value: null, confirmed: true }
              await authorizeImport()
              await recordFile(companyId, 'company-documents', docStoragePath)
              const docBuffer = Buffer.from(await file.arrayBuffer())
              const { error: docUploadError } = await serviceSupabase.storage
                .from('company-documents')
                .upload(docStoragePath, docBuffer, { contentType: file.type, upsert: false })

              if (docUploadError) {
                throw new Error(`Upload failed: ${docUploadError.message}`)
              }
              await confirmDocumentUpload()

              const { data: insertedDocument, error: docInsertError } = await supabase
                .from('company_documents')
                .insert({
                  id: identity.id,
                  import_fingerprint: identity.fingerprint,
                  file_name: file.name,
                  file_path: docStoragePath,
                  file_size: file.size,
                  file_type: file.type,
                  category: docData.category || 'other',
                  description: docData.description || null,
                  document_date: docData.documentDate || null,
                })
                .select()
                .single()

              if (docInsertError || !insertedDocument) {
                // A lost write response is not proof that the document was not saved.
                const recovered = await serviceSupabase
                  .from('company_documents')
                  .select('id,file_size')
                  .eq('file_path', docStoragePath)
                  .eq('company_id', companyId)
                  .eq('user_id', user.id)
                  .maybeSingle()
                if (!recovered.error && recovered.data?.file_size === file.size) {
                  return { value: recovered.data, confirmed: true }
                }
                throw docInsertError || new Error('Document save could not be confirmed')
              }
              return { value: insertedDocument, confirmed: true }
            },
          )
          if (!doc) throw new Error('Storage limit reached. This item was not imported.')

          results.push({
            fileId: fileMeta.id,
            success: true,
            type: 'document',
            id: doc.id,
            filename: fileMeta.suggestedFilename,
          })
          continue
        }

        // File-level duplicate check (same file size = likely same file)
        if (knownFileSizes.has(file.size)) {
          // Possible file duplicate — check if we should skip
          if (skipDuplicates) {
            results.push({
              fileId: fileMeta.id,
              success: false,
              type: fileMeta.type as 'expense' | 'invoice',
              filename: fileMeta.suggestedFilename,
              skippedAsDuplicate: true,
            })
            continue
          }
        }

        const expenseData = fileMeta.data as ExpenseData
        // Dublettkontroll
        const duplicate =
          fileMeta.type === 'expense'
            ? existingExpenses?.find(
                (exp) =>
                  exp.date === expenseData.date &&
                  exp.supplier.toLowerCase() === expenseData.supplier.toLowerCase() &&
                  Math.abs(exp.amount - expenseData.total) < 0.01,
              )
            : undefined

        if (duplicate && skipDuplicates) {
          // Skipped duplicate
          results.push({
            fileId: fileMeta.id,
            success: false,
            type: 'expense',
            filename: fileMeta.suggestedFilename,
            skippedAsDuplicate: true,
            existingExpense: duplicate,
          })
          continue
        }

        const invoiceData = fileMeta.data as InvoiceData
        // Dublettkontroll för fakturor (datum + belopp + kundnamn)
        const invoiceDuplicate =
          fileMeta.type === 'invoice'
            ? existingInvoices?.find((inv) => {
                const client = inv.client
                const nameMatch = client?.name?.toLowerCase() === invoiceData.clientName?.toLowerCase()
                const dateMatch = inv.invoice_date === invoiceData.invoiceDate
                const amountMatch = Math.abs(Number(inv.total) - invoiceData.total) < 0.01
                return (
                  (dateMatch && amountMatch) ||
                  (nameMatch && amountMatch) ||
                  (inv.invoice_number === invoiceData.invoiceNumber && invoiceData.invoiceNumber > 0)
                )
              })
            : undefined

        if (invoiceDuplicate && skipDuplicates) {
          results.push({
            fileId: fileMeta.id,
            success: false,
            type: 'invoice',
            filename: fileMeta.suggestedFilename,
            skippedAsDuplicate: true,
          })
          continue
        }

        // Resolve required conversion before creating an external file.
        const expenseAmountBase =
          fileMeta.type === 'expense'
            ? await toBase(expenseData.total, expenseData.currency || baseCurrency, baseCurrency, expenseData.date)
            : undefined

        // Ladda upp fil till Supabase Storage (expenses bucket)
        const fileExt = sanitizeStorageFilename(file.name.split('.').pop() || 'pdf')
        const year =
          fileMeta.type === 'expense'
            ? (fileMeta.data as ExpenseData).date?.substring(0, 4) || todayLocal.slice(0, 4)
            : (fileMeta.data as InvoiceData).invoiceDate?.substring(0, 4) || todayLocal.slice(0, 4)

        const storagePath =
          fileMeta.type === 'expense'
            ? `receipts/${year}/${randomUUID()}-${sanitizeStorageFilename(fileMeta.suggestedFilename)}.${fileExt}`
            : `invoices/originals/${identity.id}/${randomUUID()}-${sanitizeStorageFilename(fileMeta.suggestedFilename)}.${fileExt}`

        const uploadFile = async () => {
          const arrayBuffer = await file.arrayBuffer()
          const buffer = Buffer.from(arrayBuffer)

          const { error: uploadError } = await serviceSupabase.storage.from('expenses').upload(storagePath, buffer, {
            contentType: file.type,
            upsert: false,
          })

          if (uploadError) {
            throw new Error('File upload failed. This item was not imported; please retry.')
          }

          const { data: urlData } = serviceSupabase.storage.from('expenses').getPublicUrl(storagePath)
          return urlData?.publicUrl || null
        }

        if (fileMeta.type === 'expense') {
          // Importera som utgift
          const expenseData = fileMeta.data as ExpenseData

          if (!companyId) throw new Error('Active company required for import')
          const expenseId = identity.id
          const expense = await runAccountExternalOperation<{ id: string } | null>(
            serviceSupabase,
            user.id,
            'storage',
            async ({ reserveStorage, recordFile, confirmReceiptUpload }) => {
              const quota = await checkStorageQuota(user.id, file.size)
              if (!quota.allowed || !(await reserveStorage(file.size, quota.limitBytes))) {
                return { value: null, confirmed: true }
              }
              await authorizeImport()
              await recordFile(companyId, 'expenses', storagePath)
              const attachmentUrl = await uploadFile()
              if (!attachmentUrl) throw new Error('Uploaded file URL unavailable')
              await confirmReceiptUpload()
              const { data: inserted, error: insertError } = await supabase
                .from('expenses')
                .insert({
                  id: expenseId,
                  import_fingerprint: identity.fingerprint,
                  company_id: companyId,
                  date: expenseData.date || todayLocal,
                  supplier: expenseData.supplier,
                  subtotal: expenseData.subtotal,
                  vat_rate: expenseData.vatRate,
                  vat_amount: expenseData.vatAmount,
                  amount: expenseData.total,
                  currency: expenseData.currency || baseCurrency,
                  amount_base: expenseAmountBase,
                  category: expenseData.category || 'other',
                  notes: expenseData.notes || null,
                  attachment_url: attachmentUrl,
                  file_size: file.size,
                  user_id: user.id,
                })
                .select()
                .single()

              if (insertError || !inserted) {
                if (
                  await confirmReceiptReplacement(serviceSupabase, {
                    expenseId,
                    userId: user.id,
                    companyId,
                    url: attachmentUrl,
                    bytes: file.size,
                  })
                ) {
                  return { value: { id: expenseId }, confirmed: true }
                }
                throw insertError || new Error('Expense save could not be confirmed')
              }
              return { value: inserted, confirmed: true }
            },
          )
          if (!expense) throw new Error('Storage limit reached. This item was not imported.')

          // Track newly inserted expense for intra-batch duplicate detection
          knownFileSizes.add(file.size)
          if (expense) {
            existingExpenses?.push({
              id: expense.id,
              date: expenseData.date || todayLocal,
              supplier: expenseData.supplier,
              amount: expenseData.total,
              category: expenseData.category || 'other',
              file_size: file.size,
            })
          }

          results.push({
            fileId: fileMeta.id,
            success: true,
            type: 'expense',
            id: expense.id,
            filename: fileMeta.suggestedFilename,
            existingExpense: duplicate || undefined, // Varning om dublett importerades ändå
          })
        } else {
          if (!companyId) throw new Error('Active company required for import')
          const importedInvoiceId = identity.id
          // Resolve the base-currency rate before uploading, so a provider outage saves nothing.
          const reviewedInvoice = fileMeta.data as InvoiceData
          const invoiceCurrency = reviewedInvoice.currency || baseCurrency
          const invoiceRate = await rateToBase(invoiceCurrency, baseCurrency, reviewedInvoice.invoiceDate || todayLocal)
          const invoice = await runAccountExternalOperation<{
            id: string
            clientId: string
            createdNewClient: boolean
          } | null>(
            serviceSupabase,
            user.id,
            'storage',
            async ({ reserveStorage, recordFile, confirmReceiptUpload }) => {
              const quota = await checkStorageQuota(user.id, file.size)
              if (!quota.allowed || !(await reserveStorage(file.size, quota.limitBytes)))
                return { value: null, confirmed: true }
              await authorizeImport()
              await recordFile(companyId, 'expenses', storagePath)
              const attachmentUrl = await uploadFile()
              if (!attachmentUrl) throw new Error('Uploaded file URL unavailable')
              await confirmReceiptUpload()
              // Importera som faktura
              const invoiceData = fileMeta.data as InvoiceData

              // Preserve explicit new/existing selection and existing fallback matching.
              const clientId =
                invoiceData.selectedClientId !== undefined
                  ? invoiceData.selectedClientId
                  : matchClientByName(invoiceData.clientName, clients || [])?.id || null
              const createdNewClient = clientId === null
              if (createdNewClient && !invoiceData.clientName?.trim()) throw new Error('Fakturan saknar kundnamn')

              // Använd dagens datum om fakturadatum saknas
              const invoiceDate = invoiceData.invoiceDate || todayLocal

              // Beräkna förfallodatum om det saknas (fakturadatum + 30 dagar)
              let dueDate = invoiceData.dueDate
              if (!dueDate) {
                const dueDateObj = new Date(invoiceDate)
                dueDateObj.setDate(dueDateObj.getDate() + 30)
                dueDate = dueDateObj.toISOString().split('T')[0]
              }

              const { data: insertedInvoice, error: insertError } = await supabase.rpc('import_invoice_with_client', {
                p_invoice: {
                  id: importedInvoiceId,
                  import_fingerprint: identity.fingerprint,
                  invoice_number: invoiceData.invoiceNumber || null,
                  client_id: clientId,
                  invoice_date: invoiceDate,
                  due_date: dueDate,
                  subtotal: invoiceData.subtotal,
                  vat_rate: invoiceData.vatRate,
                  vat_amount: invoiceData.vatAmount,
                  total: invoiceData.total,
                  status: invoiceData.status === 'sent' ? 'sent' : 'paid',
                  currency: invoiceCurrency,
                  exchange_rate: invoiceRate,
                  original_pdf_url: attachmentUrl,
                },
                p_new_client_name: createdNewClient ? invoiceData.clientName : null,
                p_gig_ids: invoiceData.gigIds?.length ? invoiceData.gigIds : null,
              })

              if (
                insertError ||
                insertedInvoice?.id !== importedInvoiceId ||
                typeof insertedInvoice?.client_id !== 'string'
              ) {
                const recovered = await serviceSupabase
                  .from('invoices')
                  .select('id,client_id,original_pdf_url')
                  .eq('id', importedInvoiceId)
                  .eq('company_id', companyId)
                  .eq('user_id', user.id)
                  .maybeSingle()
                if (!recovered.error && recovered.data?.original_pdf_url === attachmentUrl) {
                  return {
                    value: { id: importedInvoiceId, clientId: recovered.data.client_id, createdNewClient },
                    confirmed: true,
                  }
                }
                throw insertError || new Error('Invoice save could not be confirmed')
              }
              return {
                value: { id: insertedInvoice.id, clientId: insertedInvoice.client_id, createdNewClient },
                confirmed: true,
              }
            },
          )
          if (!invoice) throw new Error('Storage limit reached. This item was not imported.')
          if (invoice.createdNewClient) clients!.push({ id: invoice.clientId, name: invoiceData.clientName })

          // Track for intra-batch duplicate detection
          knownFileSizes.add(file.size)

          results.push({
            fileId: fileMeta.id,
            success: true,
            type: 'invoice',
            id: invoice.id,
            filename: fileMeta.suggestedFilename,
            createdClient: invoice.createdNewClient ? invoiceData.clientName : undefined,
          })
        }
      } catch (error) {
        // A concurrent attempt or lost insert response may already have committed.
        try {
          if (await findCompleted()) {
            results.push(replayResult())
            continue
          }
        } catch {
          /* Preserve original failure; never claim an unverified save. */
        }
        console.error(`Failed to import ${fileMeta.suggestedFilename}:`, error)
        results.push({
          fileId: fileMeta.id,
          success: false,
          type: fileMeta.type,
          filename: fileMeta.suggestedFilename,
          error:
            (error as { code?: string })?.code === '23505' &&
            (error as { message?: string }).message?.includes('import_item_identities_pkey')
              ? 'This import was already processed. Choose the file again if you want to create a new import.'
              : (error as { message?: string })?.message || 'Unknown error',
        })
      }
    }

    const succeeded = results.filter((r) => r.success).length
    const failed = results.filter((r) => !r.success && !r.skippedAsDuplicate).length
    const skipped = results.filter((r) => r.skippedAsDuplicate).length
    const createdClients = results.filter((r) => r.createdClient).map((r) => r.createdClient!)

    // Batch import complete
    // createdClients info returned in response summary

    return NextResponse.json({
      results,
      summary: {
        total: metadata.length,
        succeeded,
        failed,
        skipped,
        expenses: results.filter((r) => r.success && r.type === 'expense').length,
        invoices: results.filter((r) => r.success && r.type === 'invoice').length,
        createdClients,
      },
    })
  } catch (error) {
    console.error('Batch import error:', error)
    return NextResponse.json({ error: 'Import failed' }, { status: 500 })
  }
}
