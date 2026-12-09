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
      const fileRes = await fetch(meta.url)
      if (!fileRes.ok) return null
      return await fileRes.arrayBuffer()
    } catch {
      return null
    }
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

    let incomplete = false
    const requireComplete = () => {
      if (incomplete) throw new Error(td('incompleteExport'))
    }
    setExporting(format)
    try {
      const onlyExpenses =
        selectedTypes.has('expenses') && !selectedTypes.has('invoices') && !selectedTypes.has('documents')

      // --- PDF exports ---
      if (format === 'pdf' || format === 'pdf-summary') {
        if (onlyExpenses) {
          // Direct expense PDF export (existing API)
          const params = new URLSearchParams({
            from: fromDate,
            to: toDate,
            format: 'pdf',
            locale: formatLocale,
          })
          if (format === 'pdf-summary') {
            params.set('skipAttachments', 'true')
          }
          const response = await fetch(`/api/expenses/export?${params}`)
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
        const { PDFDocument } = await import('pdf-lib')
        const mergedPdf = await PDFDocument.create()

        // 1. Add expense PDF
        if (selectedTypes.has('expenses') && expensesInRange.length > 0) {
          const params = new URLSearchParams({
            from: fromDate,
            to: toDate,
            format: 'pdf',
            locale: formatLocale,
          })
          if (format === 'pdf-summary') {
            params.set('skipAttachments', 'true')
          }
          const response = await fetch(`/api/expenses/export?${params}`)
          if (!response.ok) incomplete = true
          if (response.ok) {
            const pdfBytes = await response.arrayBuffer()
            try {
              const expensePdf = await PDFDocument.load(pdfBytes)
              const pages = await mergedPdf.copyPages(expensePdf, expensePdf.getPageIndices())
              pages.forEach((page) => mergedPdf.addPage(page))
            } catch (e) {
              incomplete = true
              console.error('Failed to merge expense PDF:', e)
            }
          }
        }

        // 2. Add invoice PDFs (generated + original)
        if (selectedTypes.has('invoices') && invoicesInRange.length > 0) {
          for (const invoice of invoicesInRange) {
            // Generated invoice PDF
            try {
              const response = await fetch(`/api/invoices/${invoice.id}/pdf`)
              if (!response.ok) incomplete = true
              if (response.ok) {
                const pdfBytes = await response.arrayBuffer()
                const invoicePdf = await PDFDocument.load(pdfBytes)
                const pages = await mergedPdf.copyPages(invoicePdf, invoicePdf.getPageIndices())
                pages.forEach((page) => mergedPdf.addPage(page))
              }
            } catch {
              incomplete = true
              console.error(`Failed to fetch invoice PDF: ${invoice.invoice_number}`)
            }
            // Original uploaded PDF (if exists)
            if (invoice.original_pdf_url) {
              try {
                const pdfBytes = await fetchOriginalPdfBytes(invoice.id)
                if (!pdfBytes) incomplete = true
                if (pdfBytes) {
                  try {
                    const originalPdf = await PDFDocument.load(pdfBytes)
                    const pages = await mergedPdf.copyPages(originalPdf, originalPdf.getPageIndices())
                    pages.forEach((page) => mergedPdf.addPage(page))
                  } catch (e) {
                    incomplete = true
                    console.error(`Failed to merge original PDF for invoice ${invoice.invoice_number}:`, e)
                  }
                }
              } catch {
                incomplete = true
                console.error(`Failed to fetch original PDF: ${invoice.invoice_number}`)
              }
            }
          }
        }

        // 3. Add company documents
        if (selectedTypes.has('documents') && documentsInRange.length > 0) {
          for (const doc of documentsInRange) {
            try {
              const signedUrl = await getDocumentSignedUrl(doc.file_path)
              if (!signedUrl) {
                incomplete = true
                continue
              }
              const response = await fetch(signedUrl)
              if (!response.ok) {
                incomplete = true
                continue
              }

              const fileBytes = await response.arrayBuffer()
              const ext = doc.file_name.split('.').pop()?.toLowerCase() || ''
              if (!['pdf', 'jpg', 'jpeg', 'png'].includes(ext)) incomplete = true

              if (ext === 'pdf') {
                try {
                  const docPdf = await PDFDocument.load(fileBytes)
                  const pages = await mergedPdf.copyPages(docPdf, docPdf.getPageIndices())
                  pages.forEach((page) => mergedPdf.addPage(page))
                } catch (e) {
                  incomplete = true
                  console.error(`Failed to merge document PDF: ${doc.file_name}`, e)
                }
              } else if (['jpg', 'jpeg', 'png'].includes(ext)) {
                // Embed image as a PDF page
                try {
                  const image =
                    ext === 'png' ? await mergedPdf.embedPng(fileBytes) : await mergedPdf.embedJpg(fileBytes)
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
                  incomplete = true
                  console.error(`Failed to embed image: ${doc.file_name}`, e)
                }
              }
            } catch {
              incomplete = true
              console.error(`Failed to fetch document: ${doc.file_name}`)
            }
          }
        }

        requireComplete()
        const finalPdfBytes = await mergedPdf.save()
        downloadBlob(
          new Blob([finalPdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
          `Dokument_${fromDate}_${toDate}.pdf`,
        )
        toast.success(t('downloadedFile', { format: 'PDF' }))
        return
      }

      // --- ZIP export ---
      if (onlyExpenses) {
        // Direct expense ZIP
        const params = new URLSearchParams({
          from: fromDate,
          to: toDate,
          format: 'zip',
          locale: formatLocale,
        })
        const response = await fetch(`/api/expenses/export?${params}`)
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

      // Add expenses
      if (selectedTypes.has('expenses') && expensesInRange.length > 0) {
        const params = new URLSearchParams({
          from: fromDate,
          to: toDate,
          format: 'zip',
          locale: formatLocale,
        })
        const response = await fetch(`/api/expenses/export?${params}`)
        if (!response.ok) incomplete = true
        if (response.ok) {
          const expenseZipBlob = await response.arrayBuffer()
          const expenseZip = await JSZip.loadAsync(expenseZipBlob)
          const folder = zip.folder(td('expensesFolder'))!
          for (const [name, file] of Object.entries(expenseZip.files)) {
            if (!file.dir) {
              const content = await file.async('arraybuffer')
              folder.file(name, content)
            }
          }
        }
      }

      // Add invoices as PDFs (generated + original)
      if (selectedTypes.has('invoices') && invoicesInRange.length > 0) {
        const folder = zip.folder(td('invoicesFolder'))!
        for (const invoice of invoicesInRange) {
          try {
            const response = await fetch(`/api/invoices/${invoice.id}/pdf`)
            if (!response.ok) incomplete = true
            if (response.ok) {
              const pdfBlob = await response.arrayBuffer()
              const fileName = `Faktura_${invoice.invoice_number}_${invoice.invoice_date}.pdf`
              folder.file(fileName, pdfBlob)
            }
          } catch {
            incomplete = true
            console.error(`Failed to fetch invoice PDF: ${invoice.invoice_number}`)
          }
          // Original uploaded PDF
          if (invoice.original_pdf_url) {
            try {
              const pdfBlob = await fetchOriginalPdfBytes(invoice.id)
              if (!pdfBlob) incomplete = true
              if (pdfBlob) {
                const fileName = `Faktura_${invoice.invoice_number}_${invoice.invoice_date}_original.pdf`
                folder.file(fileName, pdfBlob)
              }
            } catch {
              incomplete = true
              console.error(`Failed to fetch original PDF: ${invoice.invoice_number}`)
            }
          }
        }
      }

      // Add company documents
      if (selectedTypes.has('documents') && documentsInRange.length > 0) {
        const folder = zip.folder(td('documentsFolder'))!
        for (const doc of documentsInRange) {
          try {
            const signedUrl = await getDocumentSignedUrl(doc.file_path)
            if (!signedUrl) incomplete = true
            if (signedUrl) {
              const response = await fetch(signedUrl)
              if (!response.ok) incomplete = true
              if (response.ok) {
                const fileBlob = await response.arrayBuffer()
                folder.file(doc.file_name, fileBlob)
              }
            }
          } catch {
            incomplete = true
            console.error(`Failed to fetch document: ${doc.file_name}`)
          }
        }
      }

      requireComplete()
      const zipBuffer = await zip.generateAsync({ type: 'blob' })
      downloadBlob(zipBuffer, `Dokument_${fromDate}_${toDate}.zip`)
      toast.success(t('downloadedFile', { format: 'ZIP' }))
    } catch (err) {
      if (!mounted.current) return
      toast.error(err instanceof Error ? err.message : t('exportFailed'))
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
