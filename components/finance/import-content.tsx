'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { documentFilename } from '@/lib/import/document-filename'
import { useTranslations, useLocale } from 'next-intl'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useNavigationGuard } from 'nextjs-nav-guard'
import { Card, CardContent } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Upload,
  Receipt,
  FileText,
  ArrowRight,
  ArrowLeft,
  AlertTriangle,
  Sparkles,
  History,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { ALLOWED_RECEIPT_EXTENSIONS, ALLOWED_RECEIPT_TYPES, MAX_FILE_SIZE } from '@/lib/upload/file-validation'
import { readJsonSafe } from '@/lib/http'
import { completedImportIds, mergeImportResults, inspectImportResults } from '@/lib/import/results'

type Step = 'select' | 'review' | 'complete'

type SupplierData = {
  category: string
  currency: string
  count: number
}

type SupplierMapping = Record<string, SupplierData>

type DocumentData = {
  category: string
  description: string
  documentDate: string | null
}

type AnalyzedFile = {
  isRefund?: boolean
  id: string
  file: File
  type: 'expense' | 'invoice' | 'document'
  confidence: number
  manual?: boolean
  selected: boolean
  data: ExpenseData | InvoiceData | DocumentData
  suggestedFilename: string
  status: 'pending' | 'analyzing' | 'done' | 'error'
  error?: string
  isDuplicate?: boolean
  existingExpense?: {
    id: string
    date: string
    supplier: string
    amount: number
    category: string | null
  }
  usedHistoricalData?: boolean
  historicalMatchCount?: number
  showVatDetails?: boolean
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

type ClientMatchResult = {
  clientId: string | null
  confidence: number
  suggestions: Array<{
    id: string
    name: string
    similarity: number
  }>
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
  clientMatch?: ClientMatchResult
  selectedClientId?: string | null
  status?: 'sent' | 'paid'
  currency?: string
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
}

import { EXPENSE_CATEGORIES, categoryLabelStatic } from '@/lib/expenses/categories'
import { localToday } from '@/lib/dates'
import { AmountInput, ExpenseKindToggle } from '@/components/expenses/amount-fields'
import { signedAmount, vatAmounts, withRefundSign } from '@/lib/expenses/signed-amount'
import { SUPPORTED_CURRENCIES } from '@/lib/currency/exchange'
import { InvoiceGigSuggestions } from '@/components/finance/invoice-gig-suggestions'

// Every currency Amida converts, for both receipts and invoices.
const currencies: string[] = SUPPORTED_CURRENCIES

// Normalisera leverantörsnamn för matchning
function normalizeSupplier(supplier: string): string {
  return supplier
    .toLowerCase()
    .trim()
    .replace(/,?\s*(pbc|inc|ab|ltd|gmbh|as|oy|corp|llc)\.?$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Hitta bästa match i historisk data
function findHistoricalMatch(supplierName: string, mapping: SupplierMapping): SupplierData | null {
  const normalized = normalizeSupplier(supplierName)

  // Exakt match
  if (mapping[normalized]) {
    return mapping[normalized]
  }

  // Partiell match
  for (const [knownSupplier, data] of Object.entries(mapping)) {
    if (normalized.includes(knownSupplier) || knownSupplier.includes(normalized)) {
      return data
    }
  }

  return null
}

// Håll varje uppladdning tryggt under plattformens ~4.5 MB gräns för request-body
const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024

export default function ImportPage() {
  const t = useTranslations('expense')
  const tc = useTranslations('common')
  const ti = useTranslations('invoice')
  const td = useTranslations('documents')
  const locale = useLocale()
  const { symbol: baseCurrencySymbol } = useBaseCurrency()
  const [currentStep, setCurrentStep] = useState<Step>('select')
  const [confirmReset, setConfirmReset] = useState(false)
  const [files, setFiles] = useState<AnalyzedFile[]>([])
  const [analyzing, setAnalyzing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importResults, setImportResults] = useState<ImportResult[]>([])
  const [supplierMapping, setSupplierMapping] = useState<SupplierMapping>({})
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Hämta leverantörsmappning vid sidladdning
  useEffect(() => {
    async function fetchSupplierMapping() {
      try {
        const response = await fetch('/api/expenses/supplier-categories')
        if (response.ok) {
          const data = await readJsonSafe<{ mapping?: SupplierMapping }>(response)
          setSupplierMapping(data?.mapping || {})
        }
      } catch (err) {
        console.error('Failed to fetch supplier mapping:', err)
      }
    }
    fetchSupplierMapping()
  }, [])

  // Kontrollera dubletter när vi går till review-steget
  const [duplicatesChecked, setDuplicatesChecked] = useState(false)
  // Raw input strings for the editable amount fields, so they can be cleared and
  // accept in-progress decimals; keyed by `${fileId}:${field}`. The field being
  // typed keeps its draft; recomputed siblings have theirs cleared.
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({})
  const draftVal = (fileId: string, field: string, num: number) =>
    amountDrafts[`${fileId}:${field}`] ?? (num ? String(num) : '')
  const setDrafts = (fileId: string, set: Record<string, string>, clear: string[] = []) =>
    setAmountDrafts((d) => {
      const n = { ...d }
      for (const f of clear) delete n[`${fileId}:${f}`]
      for (const [k, v] of Object.entries(set)) n[`${fileId}:${k}`] = v
      return n
    })
  useEffect(() => {
    if (currentStep === 'review' && !duplicatesChecked) {
      const analyzedFiles = files.filter((f) => f.status === 'done' && (f.type === 'expense' || f.type === 'invoice'))
      if (analyzedFiles.length > 0) {
        checkDuplicates()
        setDuplicatesChecked(true)
      }
    }
    // Reset when going back to select
    if (currentStep === 'select') {
      setDuplicatesChecked(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- checkDuplicates reads from files which is already in deps
  }, [currentStep, files, duplicatesChecked])

  // Beräkna statistik
  const analyzedFiles = files.filter((f) => f.status === 'done')
  const completedIds = completedImportIds(importResults)
  const failedImportCount = importResults.filter((result) => !result.success && !result.skippedAsDuplicate).length
  const hasUnsavedFiles = files.some((file) => !completedIds.has(file.id))
  const navigationGuard = useNavigationGuard({ enabled: hasUnsavedFiles })

  const selectedFiles = files.filter((f) => f.selected && f.status === 'done' && !completedIds.has(f.id))
  const expenses = selectedFiles.filter((f) => f.type === 'expense')
  const invoices = selectedFiles.filter((f) => f.type === 'invoice')
  const duplicates = selectedFiles.filter((f) => f.isDuplicate)
  const analyzeProgress = files.length > 0 ? Math.round((analyzedFiles.length / files.length) * 100) : 0

  // Hantera filval
  const handleFileSelect = useCallback(
    (selectedFiles: FileList | null) => {
      if (!selectedFiles) return

      const validFiles = Array.from(selectedFiles).filter((file) => {
        if (!ALLOWED_RECEIPT_TYPES.includes(file.type as (typeof ALLOWED_RECEIPT_TYPES)[number])) {
          return false
        }
        if (file.size === 0 || file.size > MAX_FILE_SIZE) {
          return false
        }
        return true
      })

      if (validFiles.length === 0) {
        setError(t('noValidFilesFound'))
        return
      }

      const newFiles: AnalyzedFile[] = validFiles.map((file) => ({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        file,
        type: 'expense',
        confidence: 0,
        selected: true,
        data: {
          date: null,
          supplier: '',
          subtotal: 0,
          vatRate: 25,
          vatAmount: 0,
          total: 0,
          currency: 'SEK',
          category: 'other',
        },
        suggestedFilename: file.name,
        status: 'pending',
      }))

      setFiles(newFiles)
      const rejected = Array.from(selectedFiles).filter((file) => !validFiles.includes(file))
      setError(rejected.length ? t('filesNotSelected', { files: rejected.map((file) => file.name).join(', ') }) : null)
    },
    [t],
  )

  // Drag & drop handlers
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      handleFileSelect(e.dataTransfer.files)
    },
    [handleFileSelect],
  )

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }, [])

  // Analysera filer med AI
  const analyzeFiles = async () => {
    setAnalyzing(true)
    setError(null)

    const BATCH_SIZE = 3

    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE)

      await Promise.all(
        batch.map(async (file) => {
          setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, status: 'analyzing' as const } : f)))

          try {
            const formData = new FormData()
            formData.append('file', file.file)

            const response = await fetch('/api/import/analyze', {
              method: 'POST',
              body: formData,
            })

            const result = (await readJsonSafe(response)) as {
              type: 'expense' | 'invoice' | 'document'
              data: ExpenseData & InvoiceData & DocumentData
              confidence: number
              suggestedFilename: string
              clientMatch?: ClientMatchResult
              error?: string
            } | null

            if (!response.ok || !result) {
              if (response.status === 413) throw new Error(t('importFilesTooLarge'))
              throw new Error(result?.error || t('analysisFailed'))
            }

            setFiles((prev) =>
              prev.map((f) => {
                if (f.id !== file.id) return f

                let finalData = result.data
                let usedHistoricalData = false
                let historicalMatchCount = 0

                // Om det är en utgift, försök matcha kategori mot historisk data
                if (result.type === 'expense' && result.data.supplier) {
                  const historicalMatch = findHistoricalMatch(result.data.supplier, supplierMapping)
                  if (historicalMatch) {
                    // Använd historisk kategori (valuta läses från dokumentet)
                    finalData = {
                      ...result.data,
                      category: historicalMatch.category,
                    }
                    usedHistoricalData = true
                    historicalMatchCount = historicalMatch.count
                  }
                }

                // Hantera faktura med klientmatchning
                if (result.type === 'invoice' && result.clientMatch) {
                  finalData = {
                    ...finalData,
                    clientMatch: result.clientMatch,
                    selectedClientId:
                      result.clientMatch.clientId && result.clientMatch.confidence >= 0.85
                        ? result.clientMatch.clientId
                        : undefined,
                  }
                }
                // Not yet due = most likely just sent (e.g. through a Peppol operator), so keep it unpaid.
                if (result.type === 'invoice') {
                  const due = result.data.dueDate
                  finalData = { ...finalData, status: due && due >= localToday() ? 'sent' : 'paid' }
                }

                return {
                  ...f,
                  type: result.type,
                  confidence: result.confidence,
                  data: finalData,
                  suggestedFilename: documentFilename(result.suggestedFilename, f.file.name),
                  status: 'done' as const,
                  usedHistoricalData,
                  historicalMatchCount,
                }
              }),
            )
          } catch (err) {
            setFiles((prev) =>
              prev.map((f) =>
                f.id === file.id
                  ? {
                      ...f,
                      status: 'error' as const,
                      error: err instanceof Error ? err.message : t('unknownError'),
                    }
                  : f,
              ),
            )
          }
        }),
      )

      // Small delay between batches to avoid overwhelming the server
      if (i + BATCH_SIZE < files.length) {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }

    setAnalyzing(false)
    setCurrentStep('review')
  }

  // Kontrollera dubletter mot befintliga utgifter
  const checkDuplicates = async () => {
    // Check expense duplicates
    const expenseFiles = files.filter((f) => f.status === 'done' && f.type === 'expense')
    const expensesToCheck = expenseFiles
      .map((f) => {
        const data = f.data as ExpenseData
        return {
          id: f.id,
          date: data.date,
          supplier: data.supplier,
          amount: data.total,
        }
      })
      .filter((e) => e.date && e.supplier && e.amount)

    if (expensesToCheck.length > 0) {
      try {
        const response = await fetch('/api/expenses/check-duplicate', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expenses: expensesToCheck.map((e) => ({
              date: e.date,
              supplier: e.supplier,
              amount: e.amount,
            })),
          }),
        })

        if (response.ok) {
          const data = await readJsonSafe<{
            results?: { isDuplicate: boolean; existingExpense?: AnalyzedFile['existingExpense'] }[]
          }>(response)
          setFiles((prev) =>
            prev.map((f) => {
              if (f.type !== 'expense' || f.status !== 'done') return f

              const fileData = f.data as ExpenseData
              const matchIndex = expensesToCheck.findIndex(
                (e) => e.date === fileData.date && e.supplier === fileData.supplier && e.amount === fileData.total,
              )

              const dupResult = data?.results?.[matchIndex]
              if (matchIndex >= 0 && dupResult) {
                return {
                  ...f,
                  isDuplicate: dupResult.isDuplicate,
                  existingExpense: dupResult.existingExpense,
                  selected: dupResult.isDuplicate ? false : f.selected,
                }
              }
              return f
            }),
          )
        }
      } catch (err) {
        console.error('Expense duplicate check failed:', err)
      }
    }

    // Check invoice duplicates
    const invoiceFiles = files.filter((f) => f.status === 'done' && f.type === 'invoice')
    if (invoiceFiles.length > 0) {
      try {
        const response = await fetch('/api/import/check-invoice-duplicates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            invoices: invoiceFiles.map((f) => {
              const data = f.data as InvoiceData
              return {
                id: f.id,
                invoiceNumber: data.invoiceNumber,
                clientName: data.clientName,
                invoiceDate: data.invoiceDate,
                total: data.total,
              }
            }),
          }),
        })

        if (response.ok) {
          const data = await readJsonSafe<{ results?: { id: string; isDuplicate: boolean }[] }>(response)
          setFiles((prev) =>
            prev.map((f) => {
              if (f.type !== 'invoice' || f.status !== 'done') return f
              const match = data?.results?.find((r: { id: string; isDuplicate: boolean }) => r.id === f.id)
              if (match?.isDuplicate) {
                return { ...f, isDuplicate: true, selected: false }
              }
              return f
            }),
          )
        }
      } catch (err) {
        console.error('Invoice duplicate check failed:', err)
      }
    }
  }

  // Uppdatera fil
  const updateFile = (id: string, updates: Partial<AnalyzedFile>) => {
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...updates } : f)))
  }

  // Uppdatera fildata
  const updateFileData = (id: string, dataUpdates: Partial<ExpenseData | InvoiceData | DocumentData>) => {
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, data: { ...f.data, ...dataUpdates } } : f)))
  }

  // Kept on the file too, so the choice survives while the amount is empty.
  const isRefundFile = (file: AnalyzedFile) => file.isRefund ?? (file.data as ExpenseData).total < 0

  const setRefund = (file: AnalyzedFile, isRefund: boolean) => {
    const { subtotal, vatAmount, total } = file.data as ExpenseData
    updateFile(file.id, { isRefund })
    updateFileData(file.id, {
      subtotal: withRefundSign(subtotal, isRefund),
      vatAmount: withRefundSign(vatAmount, isRefund),
      total: withRefundSign(total, isRefund),
    })
  }

  const changeExpenseAmount = (file: AnalyzedFile, field: 'total' | 'subtotal', text: string, negative: boolean) => {
    setDrafts(file.id, { [field]: text }, [field === 'total' ? 'subtotal' : 'total'])
    const value = signedAmount(text, negative || isRefundFile(file))
    updateFileData(file.id, vatAmounts(field, value, (file.data as ExpenseData).vatRate))
  }

  // Ändra dokumenttyp
  const changeFileType = (id: string, newType: 'expense' | 'invoice' | 'document') => {
    setFiles((prev) =>
      prev.map((f) => {
        if (f.id !== id || f.type === newType) return f

        let newData: ExpenseData | InvoiceData | DocumentData

        if (newType === 'document') {
          newData = {
            category: 'other',
            description: f.file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '),
            documentDate: null,
          }
        } else if (newType === 'expense') {
          const prev = f.data as InvoiceData & ExpenseData
          newData = {
            date: prev.invoiceDate || prev.date || null,
            supplier: prev.clientName || prev.supplier || t('unknownSupplier'),
            subtotal: prev.subtotal || 0,
            vatRate: prev.vatRate ?? 25,
            vatAmount: prev.vatAmount || 0,
            total: prev.total || 0,
            currency: 'SEK',
            category: 'other',
            notes: '',
          }
        } else {
          const prev = f.data as ExpenseData & InvoiceData
          newData = {
            invoiceNumber: prev.invoiceNumber || 0,
            clientName: prev.supplier || prev.clientName || t('unknownClient'),
            invoiceDate: prev.date || prev.invoiceDate || new Date().toISOString().split('T')[0],
            dueDate: prev.dueDate || new Date().toISOString().split('T')[0],
            subtotal: prev.subtotal || 0,
            vatRate: prev.vatRate ?? 25,
            vatAmount: prev.vatAmount || 0,
            total: prev.total || 0,
          }
        }

        return {
          ...f,
          type: newType,
          data: newData,
          usedHistoricalData: false,
        }
      }),
    )
  }

  function reviewManualDocuments() {
    if (analyzing || importing) return
    setFiles((previous) =>
      previous.map((file) => ({
        ...file,
        type: 'document',
        status: 'done',
        selected: true,
        manual: true,
        data: { category: 'other', description: '', documentDate: null },
        suggestedFilename: file.file.name,
        confidence: 0,
        error: undefined,
      })),
    )
    setError(null)
    setCurrentStep('review')
  }

  // Importera valda filer
  const handleImport = async () => {
    if (selectedFiles.length === 0) {
      toast.error(t('selectAtLeastOneFile'))
      return
    }

    setImporting(true)
    setError(null)

    try {
      // Dela upp filerna i mindre grupper så varje request håller sig under
      // plattformens gräns för request-body (flera stora PDF:er i en och samma
      // request gav förut ett 413 som kraschade response.json() i WebKit).
      const chunks: AnalyzedFile[][] = []
      let current: AnalyzedFile[] = []
      let currentBytes = 0
      for (const f of selectedFiles) {
        if (current.length > 0 && currentBytes + f.file.size > MAX_UPLOAD_BYTES) {
          chunks.push(current)
          current = []
          currentBytes = 0
        }
        current.push(f)
        currentBytes += f.file.size
      }
      if (current.length > 0) chunks.push(current)

      let allResults: ImportResult[] = [...importResults]

      for (const chunk of chunks) {
        const formData = new FormData()

        const metadata = chunk.map((f) => ({
          id: f.id,
          type: f.type,
          data: f.data,
          suggestedFilename: documentFilename(f.suggestedFilename, f.file.name),
        }))
        formData.append('metadata', JSON.stringify(metadata))
        formData.append('skipDuplicates', 'false')

        chunk.forEach((f) => {
          formData.append(
            `file_${f.id}`,
            f.file,
            f.type === 'document' ? documentFilename(f.suggestedFilename, f.file.name) : f.file.name,
          )
        })

        const response = await fetch('/api/import/batch', {
          method: 'POST',
          body: formData,
        })

        const result = await readJsonSafe<{ error?: string; results?: ImportResult[] }>(response)

        if (!response.ok || !result) {
          if (response.status === 413) throw new Error(t('importFilesTooLarge'))
          throw new Error(result?.error || t('importServerError', { status: response.status || 0 }))
        }

        const inspected = inspectImportResults(
          result.results,
          chunk.map((file) => file.id),
        )
        const chunkResults = inspected.acknowledged
        allResults = mergeImportResults(allResults, chunkResults)
        // Retain every acknowledged result even if a later request fails.
        // Successfully saved/skipped files must not be sent again on retry.
        setImportResults([...allResults])
        const finishedIds = completedImportIds(chunkResults)
        setFiles((previous) => previous.map((file) => (finishedIds.has(file.id) ? { ...file, selected: false } : file)))
        if (!inspected.complete) throw new Error(t('importUnconfirmed'))
      }

      setImportResults(allResults)
      setCurrentStep('complete')

      const succeeded = allResults.filter((r) => r.success).length
      const failed = allResults.filter((r) => !r.success && !r.skippedAsDuplicate).length
      const skipped = allResults.filter((r) => r.skippedAsDuplicate).length

      if (succeeded > 0 && failed === 0) {
        toast.success(
          t('importedFiles', { count: succeeded }) + (skipped > 0 ? `, ${t('skippedFiles', { count: skipped })}` : ''),
        )
      } else if (failed > 0) {
        toast.warning(t('importPartialSuccess', { succeeded, failed }))
      }
    } catch (err) {
      // A transport failure can happen after the server committed the import.
      // Do not imply that nothing was saved or encourage a blind retry.
      setError(
        err instanceof TypeError ? t('importUnconfirmed') : err instanceof Error ? err.message : t('importFailed'),
      )
    } finally {
      setImporting(false)
    }
  }

  // Återställ
  const resetImport = () => {
    setFiles([])
    setCurrentStep('select')
    setImportResults([])
    setError(null)
    setAmountDrafts({})
    setConfirmReset(false)
  }
  const handleReset = () => {
    if (importing || analyzing) return
    if (hasUnsavedFiles) setConfirmReset(true)
    else resetImport()
  }

  return (
    <div className="container mx-auto py-8 space-y-8 max-w-5xl">
      <ConfirmDialog
        open={navigationGuard.active}
        onOpenChange={(open) => {
          if (!open) navigationGuard.reject()
        }}
        title={t('discardImportTitle')}
        description={t(importing || analyzing ? 'importInProgressLeave' : 'discardImportDescription')}
        cancelLabel={t('keepReviewing')}
        confirmLabel={t('discardImport')}
        confirmDisabled={importing || analyzing}
        variant="destructive"
        onConfirm={navigationGuard.accept}
      />
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('discardImportTitle')}
        description={t('discardImportDescription')}
        cancelLabel={t('keepReviewing')}
        confirmLabel={t('discardImport')}
        variant="destructive"
        onConfirm={resetImport}
      />
      <ol className="flex items-center justify-center gap-3 px-1 sm:gap-6">
        {[
          { step: 'select', label: t('selectFiles') },
          { step: 'review', label: t('review') },
          { step: 'complete', label: t('done') },
        ].map((item, index) => (
          <li
            key={item.step}
            aria-current={currentStep === item.step ? 'step' : undefined}
            className={`flex min-w-0 items-center gap-1.5 text-xs sm:text-sm ${currentStep === item.step ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${currentStep === item.step ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}
            >
              {(currentStep === 'complete' && item.step !== 'complete') ||
              (currentStep === 'review' && item.step === 'select') ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                index + 1
              )}
            </span>
            {item.label}
          </li>
        ))}
      </ol>

      {error && (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Step 1: Select files - Premium design */}
      {currentStep === 'select' && (
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <div
              onDrop={(event) => {
                if (analyzing) event.preventDefault()
                else handleDrop(event)
              }}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              className={isDragging && !analyzing ? 'bg-primary/5' : undefined}
            >
              <button
                type="button"
                disabled={analyzing}
                aria-describedby="import-file-formats"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-4 font-medium hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                <Upload aria-hidden="true" className="h-5 w-5" />
                {t(files.length ? 'changeFileSelection' : 'selectFiles')}
              </button>
              <p id="import-file-formats" className="px-4 pb-4 text-center text-xs text-muted-foreground">
                <span className="hidden sm:inline">{t('dragAndDropFiles')}. </span>
                {t('fileFormatsWithSize')}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                disabled={analyzing}
                accept={ALLOWED_RECEIPT_EXTENSIONS}
                className="hidden"
                onChange={(event) => {
                  if (event.target.files?.length) handleFileSelect(event.target.files)
                  event.target.value = ''
                }}
              />
            </div>

            {files.length > 0 && (
              <div className="border-t p-6 bg-muted/30">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{t('filesSelected', { count: files.length })}</span>
                    {Object.keys(supplierMapping).length > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                        <History className="h-3 w-3" />
                        {t('learningFromSuppliers', { count: Object.keys(supplierMapping).length })}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Button onClick={analyzeFiles} disabled={analyzing} size="lg">
                      {analyzing ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          {t('analyzing')} {analyzeProgress}%
                        </>
                      ) : (
                        <>
                          <Sparkles className="mr-2 h-4 w-4" />
                          {t('analyzeWithAI')}
                        </>
                      )}
                    </Button>
                    <Button variant="ghost" onClick={reviewManualDocuments} disabled={analyzing || importing}>
                      {t('attachDocumentsManually')}
                    </Button>
                  </div>
                </div>

                {/* File list with progress */}
                <div className="space-y-2">
                  {files.map((file) => (
                    <div
                      key={file.id}
                      className={`
                        flex flex-wrap items-center gap-3 p-3 rounded-lg transition-all
                        ${file.status === 'analyzing' ? 'bg-primary/5 ring-1 ring-primary/20' : 'bg-background'}
                      `}
                    >
                      <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="flex-1 truncate text-sm">{file.file.name}</span>
                      <span className="text-xs text-muted-foreground">{(file.file.size / 1024).toFixed(0)} KB</span>
                      {file.status === 'pending' && <div className="w-4 h-4 rounded-full bg-muted" />}
                      {file.status === 'analyzing' && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                      {file.status === 'done' && <CheckCircle2 className="h-4 w-4 text-green-500" />}
                      {file.status === 'error' && <XCircle className="h-4 w-4 text-red-500" />}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Step 2: Review - Inline editing */}
      {currentStep === 'review' && (
        <div className="space-y-6">
          {/* Summary row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 rounded-lg border bg-background p-3">
            {[
              { label: t('readyToReview'), count: analyzedFiles.length },
              { label: t('expenses'), count: expenses.length },
              { label: ti('invoices'), count: invoices.length },
              { label: t('duplicates'), count: duplicates.length },
            ].map(({ label, count }) => (
              <div key={label} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-semibold tabular-nums">{count}</span>
              </div>
            ))}
          </div>

          {/* Inline editable file cards */}
          <div className="space-y-3">
            {files
              .filter((f) => f.status === 'done')
              .map((file) => (
                <Card
                  key={file.id}
                  className={`
                  transition-all duration-200 overflow-hidden
                  ${!file.selected ? 'opacity-50' : ''}
                  ${file.isDuplicate ? 'ring-1 ring-amber-300' : ''}
                `}
                >
                  <div className="p-4">
                    {/* Top row: checkbox, type, filename, badges, delete */}
                    <div className="flex flex-wrap items-center gap-3 mb-3">
                      <Checkbox
                        checked={file.selected}
                        onCheckedChange={(checked) => updateFile(file.id, { selected: !!checked })}
                      />

                      <Select
                        value={file.type}
                        onValueChange={(value: 'expense' | 'invoice' | 'document') => changeFileType(file.id, value)}
                      >
                        <SelectTrigger
                          className={`
                        h-9 w-32 shrink-0 text-xs font-semibold border-0
                        ${
                          file.type === 'expense'
                            ? 'bg-orange-100 text-orange-700 hover:bg-orange-200 dark:bg-orange-900/30 dark:text-orange-400'
                            : file.type === 'document'
                              ? 'bg-purple-100 text-purple-700 hover:bg-purple-200 dark:bg-purple-900/30 dark:text-purple-400'
                              : 'bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400'
                        }
                      `}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="expense">{t('expenseType')}</SelectItem>
                          <SelectItem value="invoice">{t('invoiceType')}</SelectItem>
                          <SelectItem value="document">{t('documentType')}</SelectItem>
                        </SelectContent>
                      </Select>

                      <span className="text-sm font-medium break-words min-w-0 basis-full sm:basis-auto sm:flex-1">
                        {file.file.name}
                      </span>

                      <div className="flex items-center gap-2">
                        {/* Confidence badge */}
                        <span
                          className={`
                        text-xs px-2 py-0.5 rounded-full
                        ${
                          file.manual
                            ? 'bg-muted text-muted-foreground'
                            : file.confidence >= 0.9
                              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                              : file.confidence >= 0.7
                                ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
                                : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                        }
                      `}
                        >
                          {file.manual
                            ? t('manualDocument')
                            : `${Math.round(file.confidence * 100)}% ${t('confident')}`}
                        </span>

                        {/* Historical data badge */}
                        {file.usedHistoricalData && (
                          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                            <History className="h-3 w-3" />
                            {t('basedOnPrevious', { count: file.historicalMatchCount ?? 0 })}
                          </span>
                        )}

                        {/* Duplicate badge */}
                        {file.isDuplicate && (
                          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                            <AlertTriangle className="h-3 w-3" />
                            {t('duplicate')}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Duplicate warning with action buttons */}
                    {file.isDuplicate && file.existingExpense && (
                      <div className="ml-8 mb-3 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                            <div>
                              <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                                {t('expenseAlreadyExists')}
                              </p>
                              <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                                {file.existingExpense.supplier} - {file.existingExpense.amount.toLocaleString('sv-SE')}{' '}
                                {baseCurrencySymbol} ({file.existingExpense.date})
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              variant="outline"
                              size="sm"
                              className={`h-7 text-xs ${file.selected ? 'bg-amber-100 dark:bg-amber-900/30 border-amber-300 dark:border-amber-900/40' : ''}`}
                              onClick={() => updateFile(file.id, { selected: true })}
                            >
                              {t('importAnyway')}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className={`h-7 text-xs ${!file.selected ? 'bg-muted' : ''}`}
                              onClick={() => updateFile(file.id, { selected: false })}
                            >
                              {t('skip')}
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Inline editable fields */}
                    {file.type === 'expense' ? (
                      <div className="md:ml-8 space-y-3">
                        <ExpenseKindToggle
                          isRefund={isRefundFile(file)}
                          onChange={(refund) => setRefund(file, refund)}
                          className="max-w-xs"
                        />
                        {/* Main row: 4 columns */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[120px_minmax(0,1fr)_180px_160px] gap-3 items-end">
                          <div>
                            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                              {t('date')}
                            </label>
                            <Input
                              type="date"
                              value={(file.data as ExpenseData).date || ''}
                              onChange={(e) => updateFileData(file.id, { date: e.target.value })}
                              className="h-9 mt-1"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                              {t('supplier')}
                            </label>
                            <Input
                              value={(file.data as ExpenseData).supplier}
                              onChange={(e) => updateFileData(file.id, { supplier: e.target.value })}
                              placeholder={t('supplier')}
                              className="h-9 mt-1"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                              {t('amount')}
                            </label>
                            <div className="flex items-center gap-2 mt-1">
                              <AmountInput
                                aria-label={t('amount')}
                                value={draftVal(file.id, 'total', Math.abs((file.data as ExpenseData).total))}
                                onRefund={() => setRefund(file, true)}
                                onValueChange={(text, negative) => changeExpenseAmount(file, 'total', text, negative)}
                                className="h-9 font-mono text-sm"
                              />
                              <span className="text-sm text-muted-foreground font-medium w-10">
                                {(file.data as ExpenseData).currency}
                              </span>
                            </div>
                          </div>
                          <div>
                            <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                              {t('category')}
                            </label>
                            <Select
                              value={(file.data as ExpenseData).category}
                              onValueChange={(value) => updateFileData(file.id, { category: value })}
                            >
                              <SelectTrigger className="h-9 mt-1">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {EXPENSE_CATEGORIES.map((c) => (
                                  <SelectItem key={c} value={c}>
                                    {categoryLabelStatic(c, locale as 'sv' | 'en')}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {/* Toggle button for VAT details */}
                        <button
                          type="button"
                          onClick={() => updateFile(file.id, { showVatDetails: !file.showVatDetails })}
                          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {file.showVatDetails ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" />
                              {t('hideVatDetails')}
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" />
                              {t('showVatDetails')}
                            </>
                          )}
                        </button>

                        {/* Expandable VAT details section */}
                        {file.showVatDetails && (
                          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-3 rounded-lg bg-muted/50 border">
                            <div>
                              <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                                {t('currency')}
                              </label>
                              <Select
                                value={(file.data as ExpenseData).currency}
                                onValueChange={(value) => updateFileData(file.id, { currency: value })}
                              >
                                <SelectTrigger className="h-9 mt-1 bg-background">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {currencies.map((c) => (
                                    <SelectItem key={c} value={c}>
                                      {c}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div>
                              <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                                {t('net')}
                              </label>
                              <AmountInput
                                aria-label={t('net')}
                                value={draftVal(file.id, 'subtotal', Math.abs((file.data as ExpenseData).subtotal))}
                                onRefund={() => setRefund(file, true)}
                                onValueChange={(text, negative) =>
                                  changeExpenseAmount(file, 'subtotal', text, negative)
                                }
                                className="h-9 mt-1 font-mono text-sm bg-background"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                                {t('vatRate')}
                              </label>
                              <Select
                                value={(file.data as ExpenseData).vatRate.toString()}
                                onValueChange={(value) => {
                                  setDrafts(file.id, {}, ['total'])
                                  const vatRate = parseInt(value)
                                  const { subtotal } = file.data as ExpenseData
                                  updateFileData(file.id, { vatRate, ...vatAmounts('subtotal', subtotal, vatRate) })
                                }}
                              >
                                <SelectTrigger className="h-9 mt-1 bg-background">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="0">0%</SelectItem>
                                  <SelectItem value="6">6%</SelectItem>
                                  <SelectItem value="12">12%</SelectItem>
                                  <SelectItem value="25">25%</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div>
                              <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                                {t('vatAmount')}
                              </label>
                              <Input
                                type="number"
                                step="0.01"
                                value={Math.abs((file.data as ExpenseData).vatAmount) || 0}
                                disabled
                                className="h-9 mt-1 font-mono text-sm bg-muted cursor-not-allowed"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : file.type === 'document' ? (
                      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-3 md:ml-8">
                        <div>
                          <label
                            htmlFor={`document-date-${file.id}`}
                            className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium"
                          >
                            {td('documentDate')}
                          </label>
                          <Input
                            id={`document-date-${file.id}`}
                            type="date"
                            value={(file.data as DocumentData).documentDate || ''}
                            onChange={(event) => updateFileData(file.id, { documentDate: event.target.value || null })}
                            className="h-9 mt-1"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`document-name-${file.id}`}
                            className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium"
                          >
                            {td('fileName')}
                          </label>
                          <Input
                            id={`document-name-${file.id}`}
                            value={file.suggestedFilename}
                            onChange={(event) => updateFile(file.id, { suggestedFilename: event.target.value })}
                            className="h-9 mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {t('category')}
                          </label>
                          <Select
                            value={(file.data as DocumentData).category || 'other'}
                            onValueChange={(v) => updateFileData(file.id, { category: v })}
                          >
                            <SelectTrigger className="h-9 mt-1">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="annual_report">{t('docCatAnnualReport')}</SelectItem>
                              <SelectItem value="bank_statement">{t('docCatBankStatement')}</SelectItem>
                              <SelectItem value="tax_authority">{t('docCatTaxAuthority')}</SelectItem>
                              <SelectItem value="registration">{t('docCatRegistration')}</SelectItem>
                              <SelectItem value="contract">{t('docCatContract')}</SelectItem>
                              <SelectItem value="other">{t('docCatOther')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {t('description')}
                          </label>
                          <Input
                            value={(file.data as DocumentData).description || ''}
                            onChange={(e) => updateFileData(file.id, { description: e.target.value })}
                            placeholder={t('description')}
                            className="h-9 mt-1"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3 md:ml-8">
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {ti('invoiceNumberShort')}
                          </label>
                          <Input
                            type="number"
                            placeholder="0"
                            value={(file.data as InvoiceData).invoiceNumber || ''}
                            onChange={(e) => updateFileData(file.id, { invoiceNumber: parseInt(e.target.value) || 0 })}
                            className="h-9 mt-1 font-mono"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {ti('customer')}
                          </label>
                          <Input
                            value={(file.data as InvoiceData).clientName}
                            onChange={(e) => updateFileData(file.id, { clientName: e.target.value })}
                            placeholder={ti('customer')}
                            className="h-9 mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {t('date')}
                          </label>
                          <Input
                            type="date"
                            value={(file.data as InvoiceData).invoiceDate || ''}
                            onChange={(e) => updateFileData(file.id, { invoiceDate: e.target.value })}
                            className="h-9 mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {ti('dueDate')}
                          </label>
                          <Input
                            type="date"
                            value={(file.data as InvoiceData).dueDate || ''}
                            onChange={(e) => updateFileData(file.id, { dueDate: e.target.value })}
                            className="h-9 mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {tc('total')}
                          </label>
                          <Input
                            type="number"
                            step="any"
                            placeholder="0"
                            value={draftVal(file.id, 'total', (file.data as InvoiceData).total)}
                            onChange={(e) => {
                              setDrafts(file.id, { total: e.target.value })
                              updateFileData(file.id, { total: parseFloat(e.target.value) || 0 })
                            }}
                            className="h-9 mt-1 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {ti('statusLabel')}
                          </label>
                          <Select
                            value={(file.data as InvoiceData).status || 'paid'}
                            onValueChange={(v) => updateFileData(file.id, { status: v as 'sent' | 'paid' })}
                          >
                            <SelectTrigger className="h-9 mt-1">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="sent">{ti('status.sent')}</SelectItem>
                              <SelectItem value="paid">{ti('status.paid')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <label className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            {t('currency')}
                          </label>
                          <Select
                            value={(file.data as InvoiceData).currency || 'SEK'}
                            onValueChange={(v) => updateFileData(file.id, { currency: v })}
                          >
                            <SelectTrigger className="h-9 mt-1">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Array.from(new Set([...currencies, (file.data as InvoiceData).currency || 'SEK'])).map(
                                (c) => (
                                  <SelectItem key={c} value={c}>
                                    {c}
                                  </SelectItem>
                                ),
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                    {file.type === 'invoice' && typeof (file.data as InvoiceData).selectedClientId === 'string' && (
                      <InvoiceGigSuggestions
                        key={(file.data as InvoiceData).selectedClientId as string}
                        clientId={(file.data as InvoiceData).selectedClientId as string}
                        subtotal={(file.data as InvoiceData).subtotal}
                        currency={(file.data as InvoiceData).currency || 'SEK'}
                        value={(file.data as InvoiceData).gigIds}
                        onChange={(gigIds) => updateFileData(file.id, { gigIds })}
                      />
                    )}
                  </div>
                </Card>
              ))}

            {/* Error files */}
            {files.filter((f) => f.status === 'error').length > 0 && (
              <Card className="border-red-200 bg-red-50 dark:bg-red-950/20">
                <CardContent className="p-4">
                  <h4 className="text-sm font-medium text-red-700 dark:text-red-400 mb-2">{t('couldNotAnalyze')}:</h4>
                  {files
                    .filter((f) => f.status === 'error')
                    .map((file) => (
                      <p key={file.id} className="text-sm text-red-600 dark:text-red-400">
                        {file.file.name}: {file.error}
                      </p>
                    ))}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Actions */}
          <div className="flex justify-between pt-4">
            <Button variant="outline" onClick={handleReset} disabled={importing || analyzing}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              {t('startOver')}
            </Button>
            <Button onClick={handleImport} disabled={importing || selectedFiles.length === 0} size="lg">
              {importing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('importing')}
                </>
              ) : (
                <>
                  {t('importFiles', { count: selectedFiles.length })}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Complete - Celebration */}
      {currentStep === 'complete' && (
        <Card className="text-center overflow-hidden">
          <CardContent className="pt-12 pb-8">
            {/* Success animation */}
            <div className="relative inline-flex mb-6">
              {failedImportCount > 0 ? (
                <AlertTriangle className="h-12 w-12 text-amber-600" />
              ) : (
                <>
                  <div className="w-20 h-20 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                    <CheckCircle2 className="h-10 w-10 text-green-500" />
                  </div>
                  <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-green-500 flex items-center justify-center animate-bounce">
                    <Sparkles className="h-3 w-3 text-white" />
                  </div>
                </>
              )}
            </div>

            <h2 className="text-2xl font-bold mb-2">
              {t(failedImportCount > 0 ? 'importNeedsReview' : 'importComplete')}
            </h2>
            <p className="text-muted-foreground mb-8">
              {t('importResultSummary', {
                succeeded: importResults.filter((r) => r.success).length,
                failed: failedImportCount,
                skipped: importResults.filter((result) => result.skippedAsDuplicate).length,
              })}
            </p>

            {/* Results list */}
            <div className="max-w-md mx-auto space-y-2 mb-8 text-left">
              {importResults.map((result) => (
                <div
                  key={result.fileId}
                  className={`
                    flex flex-wrap items-center gap-3 p-3 rounded-lg
                    ${result.success ? 'bg-green-50 dark:bg-green-950/20' : result.skippedAsDuplicate ? 'bg-amber-50 dark:bg-amber-950/20' : 'bg-red-50 dark:bg-red-950/20'}
                  `}
                >
                  {result.success ? (
                    <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
                  ) : result.skippedAsDuplicate ? (
                    <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-500 shrink-0" />
                  )}
                  <span className="text-sm truncate flex-1">{result.filename}</span>
                  {result.skippedAsDuplicate && (
                    <span className="text-xs text-amber-600 dark:text-amber-400">{t('duplicate')}</span>
                  )}
                  {result.error && (
                    <span className="basis-full break-words text-xs text-red-600 dark:text-red-400">
                      {result.error}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap justify-center gap-3">
              {hasUnsavedFiles && (
                <Button
                  onClick={() => {
                    setError(null)
                    setCurrentStep('review')
                  }}
                  size="lg"
                >
                  {t('reviewRemainingFiles')}
                </Button>
              )}
              <Button variant={hasUnsavedFiles ? 'outline' : 'default'} onClick={handleReset} size="lg">
                <Upload className="mr-2 h-4 w-4" />
                {t('importMore')}
              </Button>
              <Button variant="outline" asChild>
                <Link href="/expenses">
                  <Receipt className="mr-2 h-4 w-4" />
                  {t('viewExpenses')}
                </Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/finance">
                  <FileText className="mr-2 h-4 w-4" />
                  {t('viewInvoices')}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
