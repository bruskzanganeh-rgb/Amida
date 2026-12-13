'use client'

import { useState, useEffect, useRef } from 'react'
import { ExportAccountBoundary } from './export-account-boundary'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { formatYMD } from '@/lib/dates'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Loader2, Download, FileArchive, FileText, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { currencyTotals } from '@/lib/currency/totals'
import { getCompanyDocuments, getDocumentSignedUrl } from '@/lib/supabase/document-storage'
import useSWR from 'swr'

const currentYear = new Date().getFullYear()

type ExportType = 'expenses' | 'invoices' | 'documents'

type ExportFile = {
  label: string
  folder: string
  zipName: string
  kind: 'pdf' | 'png' | 'jpg' | 'other'
  load: () => Promise<ArrayBuffer | null>
}

// Several downloads at once instead of one by one; low enough not to
// overwhelm the browser or storage.
const DOWNLOAD_CONCURRENCY = 4

// Retries network errors, rate limits and server errors (a brief storage or
// function hiccup should not cost a whole export). Client errors such as 403 or
// 404 are final, so they are not retried.
async function fetchBytes(url: string, attempts = 4): Promise<ArrayBuffer | null> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let lastStatus = 0
    try {
      const response = await fetch(url)
      lastStatus = response.status
      if (response.ok) return await response.arrayBuffer()
      if (response.status !== 429 && response.status < 500) return null
    } catch {
      // network error: retry below
    }
    // A rate limit needs a longer pause than a network hiccup.
    const baseDelay = lastStatus === 429 ? 5000 : 500
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, baseDelay * 2 ** (attempt - 1)))
  }
  return null
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function fileKind(fileName: string): ExportFile['kind'] {
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  if (ext === 'pdf') return 'pdf'
  if (ext === 'png') return 'png'
  if (ext === 'jpg' || ext === 'jpeg') return 'jpg'
  return 'other'
}

// Names for a toast: the first few, then how many more.
function fileList(names: string[], max = 5): string {
  const shown = names.slice(0, max).join(', ')
  return names.length > max ? `${shown} +${names.length - max}` : shown
}

// The standard PDF font only covers Latin-1 (WinAnsi); replace anything else.
function winAnsiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
}

function wrapText(text: string, maxChars: number): string[] {
  if (!text) return ['']
  const lines: string[] = []
  for (let i = 0; i < text.length; i += maxChars) lines.push(text.slice(i, i + maxChars))
  return lines
}

export default function ExportTab() {
  return (
    <ExportAccountBoundary fallback={<Loader2 className="h-5 w-5 animate-spin" />}>
      <AccountExport />
    </ExportAccountBoundary>
  )
}

function AccountExport() {
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const t = useTranslations('expense')
  const td = useTranslations('documents')
  const formatLocale = useFormatLocale()
  const [exporting, setExporting] = useState<string | null>(null)
  const [fromYear, setFromYear] = useState(currentYear.toString())
  const [fromMonth, setFromMonth] = useState('1')
  const [toYear, setToYear] = useState(currentYear.toString())
  const [toMonth, setToMonth] = useState((new Date().getMonth() + 1).toString())
  const [selectedTypes, setSelectedTypes] = useState<Set<ExportType>>(new Set(['expenses', 'invoices', 'documents']))
  const supabase = createClient()

  // Load expense data
  const {
    data: allExpenses,
    isLoading: loadingExpenses,
    error: errorExpenses,
    mutate: retryExpenses,
  } = useSWR('export-expenses-summary', async () => {
    const { data, error } = await supabase
      .from('expenses')
      .select('date, amount, currency, attachment_url')
      .order('date', { ascending: false })
    if (error) throw error
    return data || []
  })

  // Load invoice data
  const {
    data: allInvoices,
    isLoading: loadingInvoices,
    error: errorInvoices,
    mutate: retryInvoices,
  } = useSWR('export-invoices-summary', async () => {
    const { data, error } = await supabase
      .from('invoices')
      .select('id, invoice_number, invoice_date, total, status, currency, original_pdf_url')
      .order('invoice_date', { ascending: false })
    if (error) throw error
    return data || []
  })

  // Load company documents
  const {
    data: allDocuments,
    isLoading: loadingDocuments,
    error: errorDocuments,
    mutate: retryDocuments,
  } = useSWR('export-documents-summary', async () => {
    return await getCompanyDocuments()
  })

  const loading = loadingExpenses || loadingInvoices || loadingDocuments

  // Calculate date range
  const fromDate = `${fromYear}-${fromMonth.padStart(2, '0')}-01`
  const toDate = (() => {
    const y = parseInt(toYear)
    const m = parseInt(toMonth)
    return formatYMD(new Date(y, m, 0))
  })()

  // Filter data by date range
  const expensesInRange = (allExpenses || []).filter((e) => e.date >= fromDate && e.date <= toDate)
  const invoicesInRange = (allInvoices || []).filter((i) => i.invoice_date >= fromDate && i.invoice_date <= toDate)
  const documentsInRange = (allDocuments || []).filter((d) => {
    const date = d.document_date || d.uploaded_at?.split('T')[0]
    return date && date >= fromDate && date <= toDate
  })

  const expenseTotals = currencyTotals(expensesInRange)
  const withReceipts = expensesInRange.filter((e) => e.attachment_url).length
  const invoiceTotals = currencyTotals(invoicesInRange.map((i) => ({ amount: i.total, currency: i.currency })))

  // Available years from all data sources
  const allYears = new Set<number>()
  allYears.add(currentYear)
  ;(allExpenses || []).forEach((e) => allYears.add(new Date(e.date).getFullYear()))
  ;(allInvoices || []).forEach((i) => allYears.add(new Date(i.invoice_date).getFullYear()))
  ;(allDocuments || []).forEach((d) => {
    const date = d.document_date || d.uploaded_at?.split('T')[0]
    if (date) allYears.add(new Date(date).getFullYear())
  })
  const years = [...allYears].sort((a, b) => b - a)

  const months = Array.from({ length: 12 }, (_, i) => i + 1)

  function monthLabel(m: number) {
    return new Date(2024, m - 1).toLocaleDateString(formatLocale, { month: 'long' })
  }

  function toggleType(type: ExportType) {
    setSelectedTypes((prev) => {
      const next = new Set(prev)
      if (next.has(type)) {
        next.delete(type)
      } else {
        next.add(type)
      }
      return next
    })
  }

  const hasSelectedData =
    (selectedTypes.has('expenses') && expensesInRange.length > 0) ||
    (selectedTypes.has('invoices') && invoicesInRange.length > 0) ||
    (selectedTypes.has('documents') && documentsInRange.length > 0)

  const hasAnyAttachments =
    (selectedTypes.has('expenses') && withReceipts > 0) ||
    (selectedTypes.has('invoices') && invoicesInRange.length > 0) ||
    (selectedTypes.has('documents') && documentsInRange.length > 0)

  // The original-pdf endpoint returns JSON { url } (a signed URL), not the PDF
  // bytes. Resolve it, then fetch the actual file — otherwise we'd save the JSON
  // as a corrupt ~500-byte "PDF".
  async function fetchOriginalPdfBytes(invoiceId: string): Promise<ArrayBuffer | null> {
    try {
      const metaRes = await fetch(`/api/invoices/${invoiceId}/original-pdf`)
      if (!metaRes.ok) return null
      const meta = await metaRes.json().catch(() => null)
      if (!meta?.url) return null
      return await fetchBytes(meta.url)
    } catch {
      return null
    }
  }

  async function fetchDocumentBytes(filePath: string): Promise<ArrayBuffer | null> {
    try {
      const signedUrl = await getDocumentSignedUrl(filePath)
      return signedUrl ? await fetchBytes(signedUrl) : null
    } catch {
      return null
    }
  }

  // Invoice PDFs and company documents, in export order (invoices first,
  // company documents last). Bytes are fetched a few at a time later on.
  function collectExportFiles(): ExportFile[] {
    const files: ExportFile[] = []
    if (selectedTypes.has('invoices')) {
      for (const invoice of invoicesInRange) {
        files.push({
          label: `${td('invoicesFolder')}: ${invoice.invoice_number}`,
          folder: td('invoicesFolder'),
          zipName: `Faktura_${invoice.invoice_number}_${invoice.invoice_date}.pdf`,
          kind: 'pdf',
          load: () => fetchBytes(`/api/invoices/${invoice.id}/pdf`),
        })
        if (invoice.original_pdf_url) {
          files.push({
            label: `${td('invoicesFolder')}: ${invoice.invoice_number} (original)`,
            folder: td('invoicesFolder'),
            zipName: `Faktura_${invoice.invoice_number}_${invoice.invoice_date}_original.pdf`,
            kind: 'pdf',
            load: () => fetchOriginalPdfBytes(invoice.id),
          })
        }
      }
    }
    if (selectedTypes.has('documents')) {
      for (const doc of documentsInRange) {
        files.push({
          label: doc.file_name,
          folder: td('documentsFolder'),
          zipName: doc.file_name,
          kind: fileKind(doc.file_name),
          load: () => fetchDocumentBytes(doc.file_path),
        })
      }
    }
    return files
  }

  async function handleExport(format: 'zip' | 'pdf' | 'pdf-summary') {
    if (selectedTypes.size === 0) {
      toast.error(td('selectAtLeastOne'))
      return
    }
    if (!hasSelectedData) {
      toast.error(td('noDataForPeriod'))
      return
    }

    // Files we could not download at all. These stop the export: a download
    // must never silently leave out a selected file.
    const missing: string[] = []
    const requireComplete = () => {
      if (missing.length) throw new Error(td('incompleteExport', { files: fileList(missing) }))
    }
    setExporting(format)
    try {
      const onlyExpenses =
        selectedTypes.has('expenses') && !selectedTypes.has('invoices') && !selectedTypes.has('documents')

      const expenseParams = (fileFormat: 'pdf' | 'zip') => {
        const params = new URLSearchParams({ from: fromDate, to: toDate, format: fileFormat, locale: formatLocale })
        if (format === 'pdf-summary') params.set('skipAttachments', 'true')
        return params
      }

      // --- PDF exports ---
      if (format === 'pdf' || format === 'pdf-summary') {
        if (onlyExpenses) {
          // Direct expense PDF export (existing API)
          const response = await fetch(`/api/expenses/export?${expenseParams('pdf')}`)
          if (!response.ok) {
            const errorData = await response.json().catch(() => ({ error: 'Export failed' }))
            throw new Error(errorData.error || t('exportFailed'))
          }
          const blob = await response.blob()
          downloadBlob(blob, `Dokument_${fromDate}_${toDate}.pdf`)
          toast.success(t('downloadedFile', { format: 'PDF' }))
          return
        }

        // Combined PDF — merge multiple sources with pdf-lib
        const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
        const mergedPdf = await PDFDocument.create()
        // Files we downloaded but cannot place inside a PDF (for example a
        // password-protected PDF). They get a reference page and are named in
        // a warning; the ZIP export carries the original file.
        const notEmbedded: string[] = []

        const addReferencePage = async (name: string) => {
          const font = await mergedPdf.embedFont(StandardFonts.Helvetica)
          const page = mergedPdf.addPage([595, 842])
          const lines = [td('notEmbeddedTitle'), '', name, '', td('notEmbeddedBody')]
          lines.forEach((line, i) => {
            for (const [j, part] of wrapText(winAnsiSafe(line), 80).entries()) {
              page.drawText(part, {
                x: 50,
                y: 780 - i * 22 - j * 16,
                size: i === 0 ? 14 : 11,
                font,
                color: i === 0 ? rgb(0.6, 0, 0) : rgb(0.15, 0.15, 0.15),
              })
            }
          })
          notEmbedded.push(name)
        }

        const appendPdf = async (bytes: ArrayBuffer, name: string) => {
          try {
            const source = await PDFDocument.load(bytes)
            const pages = await mergedPdf.copyPages(source, source.getPageIndices())
            pages.forEach((page) => mergedPdf.addPage(page))
          } catch (e) {
            console.error(`Could not merge PDF: ${name}`, e)
            await addReferencePage(name)
          }
        }

        const appendImage = async (bytes: ArrayBuffer, kind: 'png' | 'jpg', name: string) => {
          try {
            const image = kind === 'png' ? await mergedPdf.embedPng(bytes) : await mergedPdf.embedJpg(bytes)
            const imgPage = mergedPdf.addPage([595, 842])
            const { width: imgWidth, height: imgHeight } = image.scale(1)
            const maxWidth = 515
            const maxHeight = 760
            const scale = Math.min(maxWidth / imgWidth, maxHeight / imgHeight, 1)
            imgPage.drawImage(image, {
              x: 40 + (maxWidth - imgWidth * scale) / 2,
              y: 40 + (maxHeight - imgHeight * scale) / 2,
              width: imgWidth * scale,
              height: imgHeight * scale,
            })
          } catch (e) {
            console.error(`Could not embed image: ${name}`, e)
            await addReferencePage(name)
          }
        }

        // 1. Expenses (summary, plus receipts unless this is the summary format)
        const files = collectExportFiles()
        const expensePdfPromise =
          selectedTypes.has('expenses') && expensesInRange.length > 0
            ? fetchBytes(`/api/expenses/export?${expenseParams('pdf')}`)
            : Promise.resolve(undefined)
        const [expenseBytes, fileBytes] = await Promise.all([
          expensePdfPromise,
          mapWithConcurrency(files, DOWNLOAD_CONCURRENCY, (f) => f.load()),
        ])

        if (expenseBytes === null) missing.push(td('expensesFolder'))
        files.forEach((f, i) => {
          if (!fileBytes[i]) missing.push(f.label)
        })
        requireComplete()

        if (expenseBytes) await appendPdf(expenseBytes, td('expensesFolder'))

        // 2. Invoices, then 3. company documents last
        for (const [i, file] of files.entries()) {
          const bytes = fileBytes[i]!
          if (file.kind === 'pdf') await appendPdf(bytes, file.label)
          else if (file.kind === 'png' || file.kind === 'jpg') await appendImage(bytes, file.kind, file.label)
          else await addReferencePage(file.label)
        }

        const finalPdfBytes = await mergedPdf.save()
        downloadBlob(
          new Blob([finalPdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
          `Dokument_${fromDate}_${toDate}.pdf`,
        )
        if (notEmbedded.length) {
          toast.warning(td('partiallyEmbedded', { count: notEmbedded.length, files: fileList(notEmbedded) }), {
            duration: 15000,
          })
        } else {
          toast.success(t('downloadedFile', { format: 'PDF' }))
        }
        return
      }

      // --- ZIP export ---
      if (onlyExpenses) {
        // Direct expense ZIP
        const response = await fetch(`/api/expenses/export?${expenseParams('zip')}`)
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({ error: 'Export failed' }))
          throw new Error(errorData.error || t('exportFailed'))
        }
        const blob = await response.blob()
        downloadBlob(blob, `Utgifter_${fromDate}_${toDate}.zip`)
        toast.success(t('downloadedFile', { format: 'ZIP' }))
        return
      }

      // Combined ZIP
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()

      const files = collectExportFiles()
      const expenseZipPromise =
        selectedTypes.has('expenses') && expensesInRange.length > 0
          ? fetchBytes(`/api/expenses/export?${expenseParams('zip')}`)
          : Promise.resolve(undefined)
      const [expenseZipBytes, fileBytes] = await Promise.all([
        expenseZipPromise,
        mapWithConcurrency(files, DOWNLOAD_CONCURRENCY, (f) => f.load()),
      ])

      if (expenseZipBytes === null) missing.push(td('expensesFolder'))
      files.forEach((f, i) => {
        if (!fileBytes[i]) missing.push(f.label)
      })
      requireComplete()

      if (expenseZipBytes) {
        const expenseZip = await JSZip.loadAsync(expenseZipBytes)
        const folder = zip.folder(td('expensesFolder'))!
        for (const [name, file] of Object.entries(expenseZip.files)) {
          if (!file.dir) folder.file(name, await file.async('arraybuffer'))
        }
      }
      files.forEach((f, i) => {
        zip.folder(f.folder)!.file(f.zipName, fileBytes[i]!)
      })

      const zipBuffer = await zip.generateAsync({ type: 'blob' })
      downloadBlob(zipBuffer, `Dokument_${fromDate}_${toDate}.zip`)
      toast.success(t('downloadedFile', { format: 'ZIP' }))
    } catch (err) {
      if (!mounted.current) return
      toast.error(err instanceof Error ? err.message : t('exportFailed'), { duration: 15000 })
    } finally {
      setExporting(null)
    }
  }

  function downloadBlob(blob: Blob | ArrayBuffer, filename: string) {
    if (!mounted.current) throw new Error('Export view closed')
    const b = blob instanceof Blob ? blob : new Blob([blob])
    const url = window.URL.createObjectURL(b)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    window.URL.revokeObjectURL(url)
    document.body.removeChild(a)
  }

  if (errorExpenses || errorInvoices || errorDocuments) {
    return (
      <div role="alert" className="max-w-xl mx-auto rounded-lg border p-5 space-y-3">
        <p>{td('exportLoadError')}</p>
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => {
            void Promise.allSettled([retryExpenses(), retryInvoices(), retryDocuments()])
          }}
        >
          {td('retryLoad')}
        </Button>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const hasAnyData = (allExpenses?.length || 0) + (allInvoices?.length || 0) + (allDocuments?.length || 0) > 0

  if (!hasAnyData) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <FolderOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
        <p>{td('noDataToExport')}</p>
      </div>
    )
  }

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Download className="h-5 w-5" />
            {td('exportDocuments')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Document type selection */}
          <div className="space-y-3">
            <Label>{td('includeInExport')}</Label>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={selectedTypes.has('expenses')} onCheckedChange={() => toggleType('expenses')} />
                <span className="text-sm">{td('expensesAndReceipts')}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={selectedTypes.has('invoices')} onCheckedChange={() => toggleType('invoices')} />
                <span className="text-sm">{td('invoicesPdf')}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={selectedTypes.has('documents')} onCheckedChange={() => toggleType('documents')} />
                <span className="text-sm">{td('companyDocuments')}</span>
              </label>
            </div>
          </div>

          {/* Date range */}
          <div className="space-y-3">
            <Label>{td('periodFrom')}</Label>
            <div className="flex items-center gap-2">
              <Select value={fromYear} onValueChange={setFromYear}>
                <SelectTrigger className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((y) => (
                    <SelectItem key={y} value={y.toString()}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={fromMonth} onValueChange={setFromMonth}>
                <SelectTrigger className="flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {months.map((m) => (
                    <SelectItem key={m} value={m.toString()}>
                      {monthLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Label>{td('periodTo')}</Label>
            <div className="flex items-center gap-2">
              <Select value={toYear} onValueChange={setToYear}>
                <SelectTrigger className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((y) => (
                    <SelectItem key={y} value={y.toString()}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={toMonth} onValueChange={setToMonth}>
                <SelectTrigger className="flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {months.map((m) => (
                    <SelectItem key={m} value={m.toString()}>
                      {monthLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Summary */}
          <div className="rounded-lg bg-muted/50 p-4 space-y-2">
            <h4 className="font-medium">{td('selectedPeriod')}</h4>
            <p className="text-xs text-muted-foreground">{td('originalCurrencyTotals')}</p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              {selectedTypes.has('expenses') && (
                <>
                  <div>
                    <span className="text-muted-foreground">{t('expenseCount')}:</span>
                    <span className="ml-2 font-medium">{expensesInRange.length}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">{t('withReceipt')}:</span>
                    <span className="ml-2 font-medium">{withReceipts}</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-muted-foreground">{t('totalSum')}:</span>
                    <span className="ml-2 font-medium">
                      {expenseTotals
                        .map(
                          ({ currency, amount }) =>
                            `${amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} ${currency || td('currencyUnknown')}`,
                        )
                        .join(' · ') || '—'}
                    </span>
                  </div>
                </>
              )}
              {selectedTypes.has('invoices') && (
                <>
                  <div>
                    <span className="text-muted-foreground">{td('invoiceCount')}:</span>
                    <span className="ml-2 font-medium">{invoicesInRange.length}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">{td('invoiceTotal')}:</span>
                    <span className="ml-2 font-medium">
                      {invoiceTotals
                        .map(
                          ({ currency, amount }) =>
                            `${amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} ${currency || td('currencyUnknown')}`,
                        )
                        .join(' · ') || '—'}
                    </span>
                  </div>
                </>
              )}
              {selectedTypes.has('documents') && (
                <div className="col-span-2">
                  <span className="text-muted-foreground">{td('documentCount')}:</span>
                  <span className="ml-2 font-medium">{documentsInRange.length}</span>
                </div>
              )}
            </div>
          </div>

          {/* Export buttons */}
          <div className="space-y-2">
            <Label>{t('exportFormat')}</Label>
            <div className="grid grid-cols-1 gap-2">
              <Button
                variant="outline"
                className="justify-start h-auto py-3"
                onClick={() => handleExport('pdf-summary')}
                disabled={!!exporting || !hasSelectedData}
              >
                {exporting === 'pdf-summary' ? (
                  <Loader2 className="mr-3 h-5 w-5 animate-spin" />
                ) : (
                  <FileText className="mr-3 h-5 w-5 text-blue-600" />
                )}
                <div className="text-left">
                  <div className="font-medium">{td('pdfSummaryOnly')}</div>
                  <div className="text-xs text-muted-foreground">{td('pdfSummaryDesc')}</div>
                </div>
              </Button>

              <Button
                variant="outline"
                className="justify-start h-auto py-3"
                onClick={() => handleExport('pdf')}
                disabled={!!exporting || !hasAnyAttachments}
              >
                {exporting === 'pdf' ? (
                  <Loader2 className="mr-3 h-5 w-5 animate-spin" />
                ) : (
                  <FileText className="mr-3 h-5 w-5 text-red-600" />
                )}
                <div className="text-left">
                  <div className="font-medium">{td('pdfWithAttachments')}</div>
                  <div className="text-xs text-muted-foreground">{td('pdfWithAttachmentsDesc')}</div>
                </div>
              </Button>

              <Button
                variant="outline"
                className="justify-start h-auto py-3"
                onClick={() => handleExport('zip')}
                disabled={!!exporting || !hasSelectedData || selectedTypes.size === 0}
              >
                {exporting === 'zip' ? (
                  <Loader2 className="mr-3 h-5 w-5 animate-spin" />
                ) : (
                  <FileArchive className="mr-3 h-5 w-5 text-amber-600" />
                )}
                <div className="text-left">
                  <div className="font-medium">{td('zipExport')}</div>
                  <div className="text-xs text-muted-foreground">{td('zipExportDesc')}</div>
                </div>
              </Button>
            </div>

            {selectedTypes.has('expenses') && expensesInRange.length > 0 && withReceipts === 0 && (
              <p className="text-xs text-amber-600 mt-2">{td('noAttachmentsForPeriod')}</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
