import { NextRequest, NextResponse } from 'next/server'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/activity'
import { categoryLabelStatic } from '@/lib/expenses/categories'
import { expenseExportCsv, receiptExportFilename, exportBaseAmount } from '@/lib/expenses/export-values'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { pdfTextLines } from '@/lib/expenses/pdf-text-lines'
import JSZip from 'jszip'
import { PDFDocument, rgb } from 'pdf-lib'
import { createExportText } from '@/lib/pdf/export-text'

type Expense = {
  id: string
  date: string
  supplier: string
  amount: number
  currency: string
  amount_base: number | null
  category: string | null
  notes: string | null
  attachment_url: string | null
  gig: { project_name: string | null; venue: string | null } | null
}

// Extrahera filsökväg från public URL
function extractFilePath(attachmentUrl: string): string | null {
  try {
    // URL format: https://{project}.supabase.co/storage/v1/object/public/expenses/receipts/2025/file.jpg
    const url = new URL(attachmentUrl)
    const pathParts = url.pathname.split('/storage/v1/object/public/expenses/')
    if (pathParts.length > 1) {
      return pathParts[1]
    }
    return null
  } catch {
    return null
  }
}

// Hämta signerad URL för kvitto
async function getSignedUrl(
  attachmentUrl: string,
  supabase: ReturnType<typeof createAdminClient>,
): Promise<string | null> {
  const filePath = extractFilePath(attachmentUrl)
  if (!filePath) return null

  const { data, error } = await supabase.storage.from('expenses').createSignedUrl(filePath, 3600) // 1 timme

  if (error || !data) {
    console.error('Failed to create signed URL:', error)
    return null
  }

  return data.signedUrl
}

export async function GET(request: NextRequest) {
  try {
    // Get authenticated user
    const serverSupabase = await createServerClient()
    const {
      data: { user },
    } = await serverSupabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const supabase = createAdminClient()
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format') || 'zip'
    const locale = searchParams.get('locale') || 'sv-SE'

    // Support three modes:
    //   1. ids=a,b,c       — explicit selection (overrides date filters)
    //   2. from=&to=       — date range
    //   3. year=&month=    — legacy single month
    let year: number
    let month: number
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const idsParam = searchParams.get('ids')
    const selectedIds = idsParam
      ? idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : null

    if (fromParam && toParam) {
      // New date range mode
      year = parseInt(fromParam.substring(0, 4))
      month = parseInt(fromParam.substring(5, 7))
    } else {
      year = parseInt(searchParams.get('year') || new Date().getFullYear().toString())
      month = parseInt(searchParams.get('month') || (new Date().getMonth() + 1).toString())
    }

    // Load user locale to localize category labels in export
    const { data: userSettings } = await serverSupabase
      .from('company_settings')
      .select('locale')
      .eq('user_id', user.id)
      .single()
    const exportLocale: 'sv' | 'en' = userSettings?.locale === 'en' ? 'en' : 'sv'

    // Never guess a company or currency when membership/configuration cannot be read.
    const { data: membership, error: membershipError } = await serverSupabase
      .from('company_members')
      .select('company_id')
      .eq('user_id', user.id)
      .is('removed_at', null)
      .maybeSingle()
    if (membershipError) return NextResponse.json({ error: 'Could not verify company membership' }, { status: 503 })
    if (!membership?.company_id)
      return NextResponse.json({ error: 'Active company membership required' }, { status: 403 })
    const { data: companyRow, error: companyError } = await serverSupabase
      .from('companies')
      .select('base_currency')
      .eq('id', membership.company_id)
      .single()
    if (companyError || !companyRow?.base_currency || !/^[A-Z]{3}$/.test(companyRow.base_currency)) {
      return NextResponse.json({ error: 'Could not verify company currency' }, { status: 503 })
    }
    const baseCurrencySymbol = companyRow.base_currency

    // Beräkna start- och slutdatum
    let startDate: string
    let endDate: string

    if (fromParam && toParam) {
      startDate = fromParam
      endDate = toParam
    } else {
      startDate = `${year}-${month.toString().padStart(2, '0')}-01`
      endDate = new Date(year, month, 0).toISOString().split('T')[0]
    }

    // Hämta utgifter — antingen baserat på ids eller datumintervall
    // User-scoped reads apply RLS to both receipts and their linked gig details.
    // The admin client is reserved for signing already-authorized receipt files.
    let query = serverSupabase
      .from('expenses')
      .select(
        `
        id,
        date,
        supplier,
        amount,
        currency,
        amount_base,
        category,
        notes,
        attachment_url,
        gig:gigs(project_name, venue)
      `,
      )
      .order('date', { ascending: true })

    // Company receipts remain shared; removed members cannot export them.
    query = query.eq('company_id', membership.company_id)

    if (selectedIds && selectedIds.length > 0) {
      query = query.in('id', selectedIds)
    } else {
      query = query.gte('date', startDate).lte('date', endDate)
    }

    const { data: expenses, error } = await query

    if (error) {
      console.error('Error fetching expenses:', error)
      return NextResponse.json({ error: 'Could not fetch expenses' }, { status: 500 })
    }

    const typedExpenses = (expenses || []) as unknown as Expense[]

    if (typedExpenses.length === 0) {
      return NextResponse.json({ error: 'No expenses found for the selected month' }, { status: 404 })
    }

    const totals = expenseTotals(typedExpenses, baseCurrencySymbol)
    const totalLines = totals.map(({ amount, currency }) => `${amount.toFixed(2)} ${currency || 'unknown'}`)
    const displayAmount = (expense: Expense) => {
      const converted = exportBaseAmount(expense, baseCurrencySymbol)
      return `${(converted ?? expense.amount).toFixed(2)} ${converted === null ? expense.currency || 'unknown' : baseCurrencySymbol}`
    }

    // Filtrera ut utgifter med bilagor
    const expensesWithAttachments = typedExpenses.filter((e) => e.attachment_url)
    const failedAttachments = new Set<string>()
    const attachmentFailure = () =>
      NextResponse.json(
        {
          error:
            exportLocale === 'en'
              ? 'Some receipts could not be included. No export was downloaded. Please try again.'
              : 'Vissa kvitton kunde inte inkluderas. Ingen export laddades ner. Försök igen.',
          failedExpenseIds: [...failedAttachments],
        },
        { status: 502 },
      )

    // Build file name based on mode
    let fileBaseName: string
    let monthName: string
    if (selectedIds && selectedIds.length > 0) {
      const today = new Date().toISOString().split('T')[0]
      fileBaseName = `${today}-Kvitton-${typedExpenses.length}st`
      monthName =
        exportLocale === 'en'
          ? `${typedExpenses.length} selected receipts`
          : `${typedExpenses.length} markerade kvitton`
    } else if (fromParam && toParam) {
      fileBaseName = `${fromParam}_${toParam}-Kvitton`
      monthName = `${fromParam} – ${toParam}`
    } else {
      fileBaseName = `${year}-${month.toString().padStart(2, '0')}-Kvitton`
      monthName = new Date(year, month - 1).toLocaleDateString(locale, { month: 'long' })
    }

    // Format: individual - returnera bara URLer
    if (format === 'individual') {
      await logActivity({
        userId: user.id,
        eventType: 'expenses_exported',
        entityType: 'expenses',
        metadata: { format, year, month, count: typedExpenses.length },
      })
      return NextResponse.json({
        success: true,
        month: selectedIds && selectedIds.length > 0 ? monthName : `${monthName} ${year}`,
        totalExpenses: typedExpenses.length,
        totalWithReceipts: expensesWithAttachments.length,
        totalAmount: totals.length === 1 && totals[0].currency === baseCurrencySymbol ? totals[0].amount : null,
        baseCurrency: baseCurrencySymbol,
        totals,
        expenses: typedExpenses.map((e) => ({
          id: e.id,
          date: e.date,
          supplier: e.supplier,
          amount: e.amount,
          currency: e.currency,
          amount_base: e.amount_base,
          category: e.category,
          attachment_url: e.attachment_url,
          filename: e.attachment_url ? receiptExportFilename(e, e.attachment_url.split('.').pop() || 'jpg') : null,
        })),
      })
    }

    // Format: zip - skapa ZIP-fil med kvitton + CSV + PDF-summering
    if (format === 'zip') {
      const zip = new JSZip()

      // Overview files get a "0000_" prefix so they always sort to the top of
      // the folder (above the date-prefixed receipts), never in the middle.
      const summaryBaseName = `0000_${fileBaseName}`

      // Lägg till CSV-summering
      const csvContent = expenseExportCsv(typedExpenses, baseCurrencySymbol, exportLocale)
      zip.file(`${summaryBaseName}.csv`, csvContent)

      // Skapa PDF-summering
      const summaryPdf = await PDFDocument.create()
      const { font, boldFont, draw, width } = await createExportText(summaryPdf, typedExpenses.map(e => e.supplier).join('\n'))

      let summaryPage = summaryPdf.addPage([595, 842])
      const pageHeight = 842

      draw(summaryPage, 
        `${exportLocale === 'en' ? 'Receipts' : 'Kvitton'} - ${selectedIds && selectedIds.length > 0 ? monthName : `${monthName} ${year}`}`,
        {
          x: 50,
          y: pageHeight - 60,
          size: 20,
          font: boldFont,
          color: rgb(0, 0, 0),
        },
      )

      draw(summaryPage, 
        `${exportLocale === 'en' ? 'Generated' : 'Genererad'}: ${new Date().toLocaleDateString(locale)}`,
        {
          x: 50,
          y: pageHeight - 90,
          size: 10,
          font,
          color: rgb(0.3, 0.3, 0.3),
        },
      )

      draw(summaryPage, `${exportLocale === 'en' ? 'Expenses' : 'Antal utgifter'}: ${typedExpenses.length}`, {
        x: 50,
        y: pageHeight - 130,
        size: 12,
        font,
      })
      draw(summaryPage, 
        `${exportLocale === 'en' ? 'With receipt' : 'Antal med kvitto'}: ${expensesWithAttachments.length}`,
        {
          x: 50,
          y: pageHeight - 150,
          size: 12,
          font,
        },
      )
      draw(summaryPage, `Total: ${totalLines.join('\n')}`, {
        x: 50,
        y: pageHeight - 170,
        size: 12,
        font,
      })

      // Tabell med utgifter
      let y = pageHeight - 220 - Math.max(0, totalLines.length - 1) * 24
      draw(summaryPage, exportLocale === 'en' ? 'Date' : 'Datum', { x: 50, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Supplier' : 'Leverantör', { x: 120, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Category' : 'Kategori', { x: 300, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Amount' : 'Belopp', { x: 420, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Receipt' : 'Kvitto', { x: 500, y, size: 9, font: boldFont })
      y -= 15

      for (const expense of typedExpenses) {
        const supplierLines = pdfTextLines(expense.supplier, 170, (text) => width(text, 9))
        const categoryLines = pdfTextLines(categoryLabelStatic(expense.category, exportLocale), 110, (text) =>
          width(text, 9),
        )
        const amountLines = pdfTextLines(displayAmount(expense), 74, (text) => width(text, 9))
        const lineCount = Math.max(supplierLines.length, categoryLines.length, amountLines.length)
        for (let line = 0; line < lineCount; line++) {
          if (y < 50) {
            summaryPage = summaryPdf.addPage([595, 842])
            y = 792
            for (const [en, sv, x] of [
              ['Date', 'Datum', 50],
              ['Supplier', 'Leverantör', 120],
              ['Category', 'Kategori', 300],
              ['Amount', 'Belopp', 420],
              ['Receipt', 'Kvitto', 500],
            ] as const) {
              draw(summaryPage, exportLocale === 'en' ? en : sv, { x, y, size: 9, font: boldFont })
            }
            y -= 15
          }
          if (line === 0) {
            draw(summaryPage, expense.date, { x: 50, y, size: 9, font })
            draw(summaryPage, 
              expense.attachment_url ? (exportLocale === 'en' ? 'Yes' : 'Ja') : exportLocale === 'en' ? 'No' : 'Nej',
              { x: 500, y, size: 9, font },
            )
          }
          if (supplierLines[line]) draw(summaryPage, supplierLines[line], { x: 120, y, size: 9, font })
          if (categoryLines[line]) draw(summaryPage, categoryLines[line], { x: 300, y, size: 9, font })
          if (amountLines[line]) draw(summaryPage, amountLines[line], { x: 420, y, size: 9, font })
          y -= 12
        }
        y -= 4
      }

      const summaryPdfBytes = await summaryPdf.save()
      zip.file(`${summaryBaseName}-Summering.pdf`, summaryPdfBytes)

      // Ladda ner och lägg till kvittobilder
      for (const expense of expensesWithAttachments) {
        if (!expense.attachment_url) continue

        try {
          // Skapa signerad URL för att kunna hämta från privat bucket
          const signedUrl = await getSignedUrl(expense.attachment_url, supabase)
          if (!signedUrl) {
            console.error(`Failed to get signed URL for: ${expense.attachment_url}`)
            failedAttachments.add(expense.id)
            continue
          }

          const response = await fetch(signedUrl)
          if (response.ok) {
            const blob = await response.arrayBuffer()
            const ext = expense.attachment_url.split('.').pop() || 'jpg'
            const filename = receiptExportFilename(expense, ext)
            zip.file(filename, blob)
          } else {
            console.error(`Failed to fetch receipt (${response.status}): ${expense.attachment_url}`)
            failedAttachments.add(expense.id)
          }
        } catch (fetchError) {
          console.error(`Failed to fetch receipt: ${expense.attachment_url}`, fetchError)
          failedAttachments.add(expense.id)
        }
      }

      if (failedAttachments.size) return attachmentFailure()

      // Generera ZIP
      const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' })

      await logActivity({
        userId: user.id,
        eventType: 'expenses_exported',
        entityType: 'expenses',
        metadata: { format: 'zip', year, month, count: typedExpenses.length },
      })

      return new NextResponse(Buffer.from(zipBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${fileBaseName}.zip"`,
        },
      })
    }

    // Format: pdf - skapa PDF med summering + kvitton (bilder och PDF:er)
    if (format === 'pdf') {
      const pdfDoc = await PDFDocument.create()
      const { font, boldFont, draw, width } = await createExportText(pdfDoc, typedExpenses.map(e => e.supplier).join('\n'))

      // Sida 1: Summering
      const summaryPage = pdfDoc.addPage([595, 842]) // A4
      const { height } = summaryPage.getSize()

      draw(summaryPage, 
        `${exportLocale === 'en' ? 'Receipts' : 'Kvitton'} - ${selectedIds && selectedIds.length > 0 ? monthName : `${monthName} ${year}`}`,
        {
          x: 50,
          y: height - 60,
          size: 20,
          font: boldFont,
          color: rgb(0, 0, 0),
        },
      )

      draw(summaryPage, 
        `${exportLocale === 'en' ? 'Generated' : 'Genererad'}: ${new Date().toLocaleDateString(locale)}`,
        {
          x: 50,
          y: height - 90,
          size: 10,
          font,
          color: rgb(0.3, 0.3, 0.3),
        },
      )

      draw(summaryPage, `${exportLocale === 'en' ? 'Expenses' : 'Antal utgifter'}: ${typedExpenses.length}`, {
        x: 50,
        y: height - 130,
        size: 12,
        font,
      })
      draw(summaryPage, 
        `${exportLocale === 'en' ? 'With receipt' : 'Antal med kvitto'}: ${expensesWithAttachments.length}`,
        {
          x: 50,
          y: height - 150,
          size: 12,
          font,
        },
      )
      draw(summaryPage, `Total: ${totalLines.join('\n')}`, {
        x: 50,
        y: height - 170,
        size: 12,
        font,
      })

      // Tabell med utgifter
      let y = height - 220 - Math.max(0, totalLines.length - 1) * 24
      draw(summaryPage, exportLocale === 'en' ? 'Date' : 'Datum', { x: 50, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Supplier' : 'Leverantör', { x: 120, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Category' : 'Kategori', { x: 300, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Amount' : 'Belopp', { x: 420, y, size: 9, font: boldFont })
      draw(summaryPage, exportLocale === 'en' ? 'Receipt' : 'Kvitto', { x: 500, y, size: 9, font: boldFont })
      y -= 15

      let currentPage = summaryPage
      for (const expense of typedExpenses) {
        const supplierLines = pdfTextLines(expense.supplier, 170, (text) => width(text, 9))
        const categoryLines = pdfTextLines(categoryLabelStatic(expense.category, exportLocale), 110, (text) =>
          width(text, 9),
        )
        const amountLines = pdfTextLines(displayAmount(expense), 74, (text) => width(text, 9))
        const lineCount = Math.max(supplierLines.length, categoryLines.length, amountLines.length)
        for (let line = 0; line < lineCount; line++) {
          if (y < 50) {
            currentPage = pdfDoc.addPage([595, 842])
            y = 792
            for (const [en, sv, x] of [
              ['Date', 'Datum', 50],
              ['Supplier', 'Leverantör', 120],
              ['Category', 'Kategori', 300],
              ['Amount', 'Belopp', 420],
              ['Receipt', 'Kvitto', 500],
            ] as const) {
              draw(currentPage, exportLocale === 'en' ? en : sv, { x, y, size: 9, font: boldFont })
            }
            y -= 15
          }
          if (line === 0) {
            draw(currentPage, expense.date, { x: 50, y, size: 9, font })
            draw(currentPage, 
              expense.attachment_url ? (exportLocale === 'en' ? 'Yes' : 'Ja') : exportLocale === 'en' ? 'No' : 'Nej',
              { x: 500, y, size: 9, font },
            )
          }
          if (supplierLines[line]) draw(currentPage, supplierLines[line], { x: 120, y, size: 9, font })
          if (categoryLines[line]) draw(currentPage, categoryLines[line], { x: 300, y, size: 9, font })
          if (amountLines[line]) draw(currentPage, amountLines[line], { x: 420, y, size: 9, font })
          y -= 12
        }
        y -= 4
      }

      // Lägg till kvitton (bilder och PDF:er) — hoppa över om skipAttachments
      const addIdentificationPages = (text: string) => {
        const lines = pdfTextLines(text, 495, line => width(line, 9))
        const linesPerPage = 50 // 750 down to 64; keep a clear bottom margin.
        for (let first = 0; first < lines.length; first += linesPerPage) {
          const divider = pdfDoc.addPage([595, 842])
          draw(divider, exportLocale === 'en' ? 'Receipt attachment' : 'Kvittobilaga', {
            x: 50, y: 780, size: 18, font: boldFont,
          })
          lines.slice(first, first + linesPerPage).forEach((line, index) => {
            draw(divider, line, { x: 50, y: 750 - index * 14, size: 9, font })
          })
        }
      }

      const skipAttachments = searchParams.get('skipAttachments') === 'true'
      for (const expense of skipAttachments ? [] : expensesWithAttachments) {
        if (!expense.attachment_url) continue

        try {
          const signedUrl = await getSignedUrl(expense.attachment_url, supabase)
          if (!signedUrl) {
            console.error(`Failed to get signed URL for PDF: ${expense.attachment_url}`)
            failedAttachments.add(expense.id)
            continue
          }

          const response = await fetch(signedUrl)
          if (!response.ok) {
            console.error(`Failed to fetch receipt (${response.status}): ${expense.attachment_url}`)
            failedAttachments.add(expense.id)
            continue
          }

          const blob = await response.arrayBuffer()
          const ext = expense.attachment_url.split('.').pop()?.toLowerCase() || 'jpg'

          // Header text för kvittot
          const categoryText = categoryLabelStatic(expense.category, exportLocale)
          const headerText = `${expense.date} - ${expense.supplier} - ${expense.amount.toFixed(2)} ${expense.currency}${categoryText ? ` - ${categoryText}` : ''}`

          if (ext === 'pdf') {
            // Merga PDF-kvitto
            try {
              const receiptPdf = await PDFDocument.load(blob)
              const copiedPages = await pdfDoc.copyPages(receiptPdf, receiptPdf.getPageIndices())

              // Keep receipt pages untouched. Identification belongs on a separate
              // divider, never painted over the original receipt's top edge.
              addIdentificationPages(headerText)
              for (const copiedPage of copiedPages) pdfDoc.addPage(copiedPage)
            } catch (pdfError) {
              console.error(`Failed to merge PDF receipt: ${expense.attachment_url}`, pdfError)
              failedAttachments.add(expense.id)
              // Skapa en sida med felmeddelande
              const errorPage = pdfDoc.addPage([595, 842])
              draw(errorPage, headerText, { x: 50, y: 800, size: 10, font })
              draw(errorPage, 'Kunde inte ladda PDF-kvitto', {
                x: 50,
                y: 750,
                size: 12,
                font,
                color: rgb(0.8, 0, 0),
              })
            }
          } else {
            // Lägg till bild (JPEG/PNG)
            try {
              let image
              if (ext === 'png') {
                image = await pdfDoc.embedPng(blob)
              } else {
                image = await pdfDoc.embedJpg(blob)
              }

              const headerLines = pdfTextLines(headerText, 495, line => width(line, 10))
              // Very long identification gets its own pages, preserving usable
              // receipt size instead of shrinking the image to make room.
              const separateHeader = headerLines.length > 8
              if (separateHeader) addIdentificationPages(headerText)
              const imagePage = pdfDoc.addPage([595, 842])
              const { width: imgWidth, height: imgHeight } = image.scale(1)

              // Beräkna skalning för att passa på sidan
              const maxWidth = 495
              const imageTop = separateHeader ? 792 : 800 - headerLines.length * 14
              const maxHeight = imageTop - 50
              const scale = Math.min(maxWidth / imgWidth, maxHeight / imgHeight, 1)

              const scaledWidth = imgWidth * scale
              const scaledHeight = imgHeight * scale

              if (!separateHeader) {
                headerLines.forEach((line, index) => {
                  draw(imagePage, line, {
                    x: 50, y: 810 - index * 14, size: 10, font,
                    color: rgb(0.3, 0.3, 0.3),
                  })
                })
              }

              // Bild centrerad horisontellt
              imagePage.drawImage(image, {
                x: 50 + (maxWidth - scaledWidth) / 2,
                y: 50 + (maxHeight - scaledHeight) / 2,
                width: scaledWidth,
                height: scaledHeight,
              })
            } catch (imgError) {
              console.error(`Failed to embed image: ${expense.attachment_url}`, imgError)
              failedAttachments.add(expense.id)
              const errorPage = pdfDoc.addPage([595, 842])
              draw(errorPage, headerText, { x: 50, y: 800, size: 10, font })
              draw(errorPage, 'Kunde inte ladda bild', { x: 50, y: 750, size: 12, font, color: rgb(0.8, 0, 0) })
            }
          }
        } catch (fetchError) {
          console.error(`Failed to fetch receipt for PDF: ${expense.attachment_url}`, fetchError)
          failedAttachments.add(expense.id)
        }
      }

      if (failedAttachments.size) return attachmentFailure()
      const pdfBytes = await pdfDoc.save()

      await logActivity({
        userId: user.id,
        eventType: 'expenses_exported',
        entityType: 'expenses',
        metadata: { format: 'pdf', year, month, count: typedExpenses.length },
      })

      return new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${fileBaseName}.pdf"`,
        },
      })
    }

    return NextResponse.json({ error: 'Invalid format. Use: zip, pdf, or individual' }, { status: 400 })
  } catch (error) {
    console.error('Export error:', error)
    return NextResponse.json({ error: 'Export failed' }, { status: 500 })
  }
}
