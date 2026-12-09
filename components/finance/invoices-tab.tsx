'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useCompany } from '@/lib/hooks/use-company'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { invoiceNetTotals } from '@/lib/currency/invoice-net-totals'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { parseLocalDate, localToday } from '@/lib/dates'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import useSWR from 'swr'
import { useVirtualizer } from '@tanstack/react-virtual'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatCard } from '@/components/ui/stat-card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Plus,
  FileText,
  Download,
  Mail,
  Check,
  Trash2,
  ClipboardList,
  ChevronDown,
  Bell,
  Search,
  Loader2,
  X,
  Eye,
  CheckCircle,
  CheckCircle2,
  MoreHorizontal,
  Link2,
  FileUp,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { CreateInvoiceDialog } from '@/components/invoices/create-invoice-dialog'
import { SendInvoiceDialog } from '@/components/invoices/send-invoice-dialog'
import { SendReminderDialog } from '@/components/invoices/send-reminder-dialog'
import { EditInvoiceDialog } from '@/components/invoices/edit-invoice-dialog'
import { ExternalInvoiceDialog } from '@/components/invoices/external-invoice-dialog'
import { LinkGigsDialog } from '@/components/invoices/link-gigs-dialog'
import { TableSkeleton } from '@/components/skeletons/table-skeleton'
import { format, differenceInDays } from 'date-fns'
import { useDateLocale } from '@/lib/hooks/use-date-locale'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { formatCurrency, type SupportedCurrency } from '@/lib/currency/exchange'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PdfViewer } from '@/components/ui/pdf-viewer'
import { PageTransition } from '@/components/ui/page-transition'
import { claimAction } from '@/lib/pending-action'
import { confirmedWrite } from '@/lib/confirmed-write'

type Invoice = {
  id: string
  invoice_number: number
  invoice_date: string
  due_date: string
  paid_date: string | null
  sent_date: string | null
  sent_to_accountant_at: string | null
  subtotal: number
  vat_rate: number
  vat_amount: number
  total: number
  currency: string | null
  total_base: number | null
  exchange_rate: number | null
  status: string
  gig_id: string | null
  client_id: string
  user_id: string
  original_pdf_url: string | null
  pdf_url: string | null
  imported_from_pdf: boolean
  client: { id: string; name: string; email: string | null; invoice_language: string | null }
}

type Client = {
  archived_at?: string | null
  id: string
  name: string
}

type GigExpense = {
  id: string
  supplier: string
  amount: number
  amount_base: number | null
  currency?: string | null
  category: string | null
  notes: string | null
}

type PendingGig = {
  id: string
  fee: number
  travel_expense: number | null
  date: string
  start_date: string | null
  end_date: string | null
  total_days: number
  project_name: string | null
  client_id: string
  client_name: string
  gig_type_id: string
  gig_type_name: string
  gig_type_name_en: string | null
  gig_type_vat_rate: number
  client_payment_terms: number
  invoice_notes: string | null
  expenses: GigExpense[]
  currency: string
}

const statusConfig = {
  draft: { color: 'bg-gray-100 dark:bg-gray-800/40 text-gray-800 dark:text-gray-300' },
  sent: { color: 'bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300' },
  paid: { color: 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300' },
  overdue: { color: 'bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300' },
}

export default function InvoicesTab() {
  const t = useTranslations('invoice')
  const tGig = useTranslations('gig')
  const tc = useTranslations('common')
  const tToast = useTranslations('toast')
  const dateLocale = useDateLocale()
  const formatLocale = useFormatLocale()
  const tTeam = useTranslations('team')
  const { company, members, allMembers } = useCompany()
  const { code: baseCurrency } = useBaseCurrency()
  const { shouldFilter, currentUserId: filterUserId, loaded: filterLoaded } = useGigFilter()
  const isSharedMode = company?.gig_visibility === 'shared' && members.length > 1
  const [currentUserId, setCurrentUserId] = useState<string>('')

  const [searchQuery, setSearchQuery] = useState('')
  const [accountantFilter, setAccountantFilter] = useState<string>('all')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showCreateDialog, setShowCreateDialog] = useState(false)

  // Listen for create-invoice from the page-level button/FAB. Also claim any
  // intent buffered before this lazily-imported tab mounted (avoids a dead click).
  useEffect(() => {
    const handler = () => {
      claimAction('create-invoice')
      setShowCreateDialog(true)
    }
    if (claimAction('create-invoice')) setShowCreateDialog(true)
    window.addEventListener('create-invoice', handler)
    return () => window.removeEventListener('create-invoice', handler)
  }, [])
  const [showSendDialog, setShowSendDialog] = useState(false)
  const [showEditDialog, setShowEditDialog] = useState(false)
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null)
  const [selectedGigForInvoice, setSelectedGigForInvoice] = useState<PendingGig | null>(null)
  const [selectedPendingGigIds, setSelectedPendingGigIds] = useState<Set<string>>(new Set())
  const [showReminderDialog, setShowReminderDialog] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [invoiceToDelete, setInvoiceToDelete] = useState<Invoice | null>(null)
  const [confirmPaidInvoice, setConfirmPaidInvoice] = useState<string | null>(null)
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false)
  const [pdfPreviewData, setPdfPreviewData] = useState<Uint8Array | null>(null)
  const [pdfPreviewDownloadUrl, setPdfPreviewDownloadUrl] = useState<string | null>(null)
  const [pdfPreviewLoading, setPdfPreviewLoading] = useState(false)
  const [pdfPreviewInvoiceNumber, setPdfPreviewInvoiceNumber] = useState<number>(0)
  const [pdfPreviewFilename, setPdfPreviewFilename] = useState<string>('')
  const [mobileInvoiceLimit, setMobileInvoiceLimit] = useState(20)
  const [linkGigsInvoice, setLinkGigsInvoice] = useState<Invoice | null>(null)
  const [externalInvoiceGigs, setExternalInvoiceGigs] = useState<PendingGig[] | null>(null)
  const supabase = createClient()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showScrollHint, setShowScrollHint] = useState(true)

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setCurrentUserId(user.id)
    })
  }, [supabase.auth])

  function getMemberLabel(userId: string | null): string {
    if (!userId) return tTeam('formerMember')
    if (userId === currentUserId) return tTeam('me')
    const member = allMembers.find((m) => m.user_id === userId)
    if (member?.full_name) return member.full_name.split(' ')[0]
    if (member?.email) return member.email.split('@')[0]
    return userId.slice(0, 6)
  }

  // SWR: Invoices + reminder counts
  const {
    data: invoiceData,
    error: invoiceReadError,
    isLoading: loading,
    mutate: mutateInvoices,
  } = useSWR(
    filterLoaded ? ['invoices-with-reminders', shouldFilter, filterUserId] : null,
    async () => {
      let invoiceQuery = supabase.from('invoices').select(
        `
          *,
          client:clients(id, name, email, invoice_language)
        `,
      )
      if (shouldFilter && filterUserId) invoiceQuery = invoiceQuery.eq('user_id', filterUserId)
      const { data, error } = await invoiceQuery.order('invoice_number', { ascending: false })

      if (error) throw error
      const invoices = (data || []) as unknown as Invoice[]

      // Load reminder counts for overdue invoices
      const overdueIds = invoices.filter((inv) => inv.status === 'overdue').map((inv) => inv.id)
      const reminderCounts: Record<string, number> = {}
      if (overdueIds.length > 0) {
        const { data: reminders } = await supabase
          .from('invoice_reminders')
          .select('invoice_id, reminder_number')
          .in('invoice_id', overdueIds)
          .order('reminder_number', { ascending: false })
        for (const r of reminders || []) {
          if (!reminderCounts[r.invoice_id]) reminderCounts[r.invoice_id] = r.reminder_number
        }
      }

      return { invoices, reminderCounts }
    },
    { revalidateOnFocus: true, dedupingInterval: 10_000 },
  )

  const requestedEdit = useSearchParams().get('edit')
  const openedEdit = useRef<string | null>(null)
  useEffect(() => {
    if (!requestedEdit || openedEdit.current === requestedEdit || !invoiceData) return
    const invoice = invoiceData.invoices.find((item) => item.id === requestedEdit)
    if (!invoice) return
    openedEdit.current = requestedEdit
    setSelectedInvoice(invoice)
    setShowEditDialog(true)
  }, [requestedEdit, invoiceData])

  // Mark overdue invoices once on mount (not on every focus revalidation — that
  // fired a table-wide UPDATE every time the window regained focus).
  const overdueMarkedRef = useRef(false)
  useEffect(() => {
    if (!filterLoaded || overdueMarkedRef.current) return
    overdueMarkedRef.current = true
    ;(async () => {
      const today = localToday()
      let q = supabase.from('invoices').update({ status: 'overdue' }).eq('status', 'sent').lt('due_date', today)
      if (shouldFilter && filterUserId) q = q.eq('user_id', filterUserId)
      const { error } = await q
      if (!error) mutateInvoices()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterLoaded])

  const allInvoices = useMemo(() => invoiceData?.invoices ?? [], [invoiceData])
  const reminderCounts = invoiceData?.reminderCounts ?? {}

  // Filter invoices by search query + accountant status
  const invoices = useMemo(
    () =>
      allInvoices.filter((inv) => {
        if (accountantFilter === 'sent' && !inv.sent_to_accountant_at) return false
        if (accountantFilter === 'not_sent' && inv.sent_to_accountant_at) return false
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase()
          if (!String(inv.invoice_number).includes(q) && !(inv.client?.name?.toLowerCase() ?? '').includes(q))
            return false
        }
        return true
      }),
    [allInvoices, searchQuery, accountantFilter],
  )

  // SWR: Clients
  const { data: clients = [] } = useSWR<Client[]>(
    'clients-for-invoices',
    async () => {
      const { data } = await supabase.from('clients').select('id, name, archived_at').order('name')
      return (data || []) as Client[]
    },
    { revalidateOnFocus: true, dedupingInterval: 30_000 },
  )

  // SWR: Pending gigs (completed, not yet invoiced)
  const { data: pendingGigs = [], mutate: mutatePendingGigs } = useSWR<PendingGig[]>(
    'pending-gigs-for-invoicing',
    async () => {
      // Get gigs already linked to invoices — junction table AND legacy gig_id
      const [{ data: linkedGigs }, { data: legacyLinked }] = await Promise.all([
        supabase.from('invoice_gigs').select('gig_id'),
        supabase.from('invoices').select('gig_id').not('gig_id', 'is', null),
      ])
      const linkedGigIds = new Set<string>([
        ...(linkedGigs || []).map((g: { gig_id: string }) => g.gig_id),
        ...(legacyLinked || []).map((i: { gig_id: string | null }) => i.gig_id).filter((id): id is string => !!id),
      ])

      // Get completed gigs with fee that don't have invoices
      const { data, error } = await supabase
        .from('gigs')
        .select(
          `
          id,
          fee,
          travel_expense,
          date,
          start_date,
          end_date,
          total_days,
          project_name,
          invoice_notes,
          client_id,
          currency,
          client:clients(name, payment_terms),
          gig_type:gig_types(id, name, name_en, vat_rate)
        `,
        )
        .eq('status', 'completed')
        .not('fee', 'is', null)
        .not('client_id', 'is', null)
        .order('date', { ascending: false })

      if (error) throw error

      type RawPendingGig = typeof data extends (infer U)[] ? U : never
      const filteredGigs = (data || []).filter((gig: RawPendingGig) => gig.client && !linkedGigIds.has(gig.id))
      const gigIds = filteredGigs.map((g) => g.id)

      // Fetch expenses for these gigs
      type ExpenseRow = {
        id: string
        gig_id: string
        supplier: string
        amount: number
        amount_base: number | null
        currency: string | null
        category: string | null
        notes: string | null
      }
      let expensesData: ExpenseRow[] = []
      if (gigIds.length > 0) {
        const { data: expenses } = await supabase
          .from('expenses')
          .select('id, gig_id, supplier, amount, amount_base, currency, category, notes')
          .in('gig_id', gigIds)
        expensesData = (expenses || []) as ExpenseRow[]
      }

      // Group expenses by gig_id
      const expensesByGig = expensesData.reduce(
        (acc, expense) => {
          if (!acc[expense.gig_id]) acc[expense.gig_id] = []
          acc[expense.gig_id].push({
            id: expense.id,
            supplier: expense.supplier,
            amount: expense.amount,
            amount_base: expense.amount_base,
            currency: expense.currency,
            category: expense.category,
            notes: expense.notes,
          })
          return acc
        },
        {} as Record<string, GigExpense[]>,
      )

      return filteredGigs.map((gig) => {
        const client = gig.client
        const gigType = gig.gig_type as unknown as {
          id: string
          name: string
          name_en: string | null
          vat_rate: number
        } | null
        return {
          id: gig.id,
          fee: gig.fee!,
          travel_expense: gig.travel_expense,
          date: gig.date,
          start_date: gig.start_date,
          end_date: gig.end_date,
          total_days: gig.total_days || 1,
          project_name: gig.project_name,
          invoice_notes: gig.invoice_notes || null,
          client_id: gig.client_id!,
          client_name: client?.name || '',
          gig_type_id: gigType?.id || '',
          gig_type_name: gigType?.name || '',
          gig_type_name_en: gigType?.name_en || null,
          gig_type_vat_rate: gigType?.vat_rate || 25,
          client_payment_terms: client?.payment_terms || 30,
          expenses: expensesByGig[gig.id] || [],
          currency: gig.currency || 'SEK',
        }
      })
    },
    { revalidateOnFocus: true, dedupingInterval: 10_000 },
  )

  // Keep the summary cache scoped to the current account and All/Mine filter.
  const { data: upcomingGigs, error: upcomingReadError } = useSWR(
    filterLoaded && filterUserId ? ['upcoming-revenue', filterUserId, shouldFilter] : null,
    async () => {
      let query = supabase
        .from('gigs')
        .select('fee, fee_base, currency')
        .gte('date', localToday())
        .eq('status', 'accepted')
      if (shouldFilter) query = query.eq('user_id', filterUserId)
      const { data, error } = await query
      if (error) throw error
      return data || []
    },
    { revalidateOnFocus: true, dedupingInterval: 30_000 },
  )

  // Income cards are event-based (gigs invoiced/paid), consistent with the
  // dashboard and analytics, so a gig invoiced without an Amida invoice counts.
  const { data: invoicedPaidGigs, error: incomeReadError } = useSWR<
    { date: string; status: string; fee: number | null; fee_base: number | null; currency: string | null }[]
  >(
    filterLoaded ? ['invoiced-paid-gigs', shouldFilter, filterUserId] : null,
    async () => {
      let q = supabase.from('gigs').select('date, status, fee, fee_base, currency').in('status', ['invoiced', 'paid'])
      if (shouldFilter && filterUserId) q = q.eq('user_id', filterUserId)
      const { data, error } = await q
      if (error) throw error
      return (data || []) as {
        date: string
        status: string
        fee: number | null
        fee_base: number | null
        currency: string | null
      }[]
    },
    { revalidateOnFocus: true, dedupingInterval: 10_000 },
  )

  function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50
    const noScroll = el.scrollHeight <= el.clientHeight
    setShowScrollHint(!nearBottom && !noScroll)
  }

  const virtualizer = useVirtualizer({
    count: invoices.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 57,
    overscan: 5,
  })

  // Imported invoices (e.g. sent through a Peppol operator) have no lines to
  // render from; show the uploaded original instead of a regenerated PDF.
  async function fetchInvoicePdf(invoiceId: string, imported: boolean): Promise<Response> {
    if (!imported) return fetch(`/api/invoices/${invoiceId}/pdf`)
    const meta = await fetch(`/api/invoices/${invoiceId}/original-pdf`)
    if (!meta.ok) return meta
    const data = (await meta.json().catch(() => null)) as { url?: string } | null
    if (!data?.url) throw new Error('Original unavailable')
    return fetch(data.url)
  }

  async function downloadInvoicePdf(invoiceId: string, invoiceNumber: number, imported = false) {
    try {
      const res = await fetchInvoicePdf(invoiceId, imported)
      if (!res.ok) throw new Error()
      const disposition = res.headers.get('Content-Disposition') || ''
      const filenameMatch = disposition.match(/filename="?([^"]+)"?/)
      const filename = filenameMatch?.[1] || `Faktura-${invoiceNumber}.pdf`
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch {
      toast.error(t('errorLoadingPdf'))
    }
  }

  async function openPdfPreview(invoiceId: string, invoiceNumber: number, imported = false) {
    setPdfPreviewInvoiceNumber(invoiceNumber)
    setPdfPreviewOpen(true)
    setPdfPreviewLoading(true)
    setPdfPreviewData(null)

    try {
      const res = await fetchInvoicePdf(invoiceId, imported)
      if (!res.ok) throw new Error()
      const disposition = res.headers.get('Content-Disposition') || ''
      const filenameMatch = disposition.match(/filename="?([^"]+)"?/)
      setPdfPreviewFilename(filenameMatch?.[1] || `Faktura-${invoiceNumber}.pdf`)
      const blob = await res.blob()
      setPdfPreviewData(new Uint8Array(await blob.arrayBuffer()))
      setPdfPreviewDownloadUrl(URL.createObjectURL(blob))
    } catch {
      toast.error(t('errorLoadingPdf'))
      setPdfPreviewOpen(false)
    } finally {
      setPdfPreviewLoading(false)
    }
  }

  async function handleMarkAsSent(invoiceId: string) {
    try {
      const saved = await confirmedWrite(
        () => supabase.from('invoices').update({ status: 'sent' }).eq('id', invoiceId).select('id').single(),
        'id',
        invoiceId,
      )
      if (!saved) throw new Error('Invoice update not confirmed')
      toast.success(t('markedAsSent'))
      mutateInvoices()
    } catch {
      toast.error(t('errorOccurred'))
    }
  }

  async function markAsPaid(id: string) {
    try {
      const { data, error } = await supabase.rpc('mark_invoice_paid', {
        p_invoice_id: id,
        p_paid_date: localToday(),
      })
      if (error || data !== id) throw new Error('Payment update not confirmed')
      document.dispatchEvent(new Event('gig-status-changed'))
    } catch {
      toast.error(tToast('statusUpdateError'))
    } finally {
      // A lost response may follow a committed transaction; show actual state.
      void mutateInvoices()
    }
  }

  async function toggleSentToAccountant(invoice: Invoice) {
    const newValue = invoice.sent_to_accountant_at ? null : new Date().toISOString()
    const saved = await confirmedWrite(
      () =>
        supabase
          .from('invoices')
          .update({ sent_to_accountant_at: newValue })
          .eq('id', invoice.id)
          .select('id')
          .single(),
      'id',
      invoice.id,
    )
    if (!saved) {
      toast.error(tToast('statusUpdateError'))
    } else {
      toast.success(newValue ? tToast('markedSentToAccountant') : tToast('unmarkedSentToAccountant'))
      mutateInvoices()
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function clearSelection() {
    setSelectedIds(new Set())
  }

  // Selection scoped to currently visible (filtered) rows
  const visibleSelectedCount = invoices.reduce((n, inv) => (selectedIds.has(inv.id) ? n + 1 : n), 0)
  const allVisibleSelected = invoices.length > 0 && visibleSelectedCount === invoices.length
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected

  function toggleSelectAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        invoices.forEach((inv) => next.delete(inv.id))
      } else {
        invoices.forEach((inv) => next.add(inv.id))
      }
      return next
    })
  }

  async function markSelectedSentToAccountant(sent: boolean) {
    if (selectedIds.size === 0) return
    const requestedIds = Array.from(selectedIds)
    try {
      const { data, error } = await supabase
        .from('invoices')
        .update({ sent_to_accountant_at: sent ? new Date().toISOString() : null })
        .in('id', requestedIds)
        .select('id')
      const confirmedIds = new Set((data || []).map((row) => row.id))
      if (error || requestedIds.some((id) => !confirmedIds.has(id))) throw new Error('Incomplete invoice update')
      toast.success(sent ? tToast('markedSentToAccountant') : tToast('unmarkedSentToAccountant'))
      clearSelection()
    } catch {
      toast.error(tToast('bulkUpdateUnconfirmed'))
    } finally {
      // A partial response may follow a committed subset; reload its actual state.
      void mutateInvoices()
    }
  }

  function confirmDeleteInvoice(invoice: Invoice) {
    setInvoiceToDelete(invoice)
    setDeleteConfirmOpen(true)
  }

  async function deleteInvoice(invoice: Invoice) {
    const { error } = await supabase.rpc('delete_invoice_with_links', { p_invoice_id: invoice.id })

    if (error) {
      console.error('Error deleting invoice:', error)
      toast.error(tToast('deleteInvoiceError', { error: error.message }))
    } else {
      mutateInvoices()
      mutatePendingGigs()
      document.dispatchEvent(new Event('gig-status-changed'))
    }
  }

  return (
    <PageTransition>
      <div className="space-y-6">
        {/* Stats */}
        {(() => {
          const currentYear = new Date().getFullYear()
          // Invoiced/Paid are event-based (gigs by status), matching analytics.
          const gigTotals = (rows: { fee: number | null; fee_base: number | null; currency: string | null }[]) =>
            expenseTotals(
              rows.map((g) => ({ amount: g.fee ?? 0, amount_base: g.fee_base, currency: g.currency })),
              baseCurrency,
            )
          const yearGigs = (invoicedPaidGigs || []).filter((g) => parseLocalDate(g.date).getFullYear() === currentYear)
          const renderTotals = (totals: { amount: number; currency: string }[], ready: boolean) =>
            ready
              ? (totals.length ? totals : [{ amount: 0, currency: baseCurrency }]).map((row) => (
                  <span className="block text-lg md:text-xl tabular-nums" key={row.currency}>
                    {row.amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} {row.currency || '—'}
                  </span>
                ))
              : '—'
          const unpaid = allInvoices.filter((i) => i.status === 'sent' || i.status === 'overdue')

          return (
            <div className="invoice-summary-grid grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard
                label={t('invoicedGigsYear', { year: currentYear })}
                value={renderTotals(gigTotals(yearGigs), !!invoicedPaidGigs && !incomeReadError)}
              />
              <StatCard
                label={t('paidGigsYear', { year: currentYear })}
                value={renderTotals(
                  gigTotals(yearGigs.filter((g) => g.status === 'paid')),
                  !!invoicedPaidGigs && !incomeReadError,
                )}
              />
              <StatCard
                label={t('unpaidExcludingVat')}
                value={renderTotals(invoiceNetTotals(unpaid, baseCurrency), !!invoiceData && !invoiceReadError)}
              />
              <StatCard
                label={t('upcomingRevenue')}
                value={renderTotals(gigTotals(upcomingGigs || []), !!upcomingGigs && !upcomingReadError)}
              />
            </div>
          )
        })()}

        {/* To invoice - Completed gigs without invoice */}
        {pendingGigs.length > 0 &&
          (() => {
            const selectedGigs = pendingGigs.filter((g) => selectedPendingGigIds.has(g.id))
            const allSameClient =
              selectedGigs.length > 0 && selectedGigs.every((g) => g.client_id === selectedGigs[0].client_id)

            return (
              <Card className="border-amber-200 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/30">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                      <ClipboardList className="h-5 w-5" />
                      {t('toInvoiceCount', { count: pendingGigs.length })}
                    </CardTitle>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {selectedPendingGigIds.size > 1 && allSameClient && (
                        <Button
                          variant="outline"
                          onClick={() =>
                            setExternalInvoiceGigs(pendingGigs.filter((g) => selectedPendingGigIds.has(g.id)))
                          }
                          title={t('external.hint')}
                        >
                          <FileUp className="h-4 w-4 mr-1" />
                          {t('external.buttonCount', { count: selectedPendingGigIds.size })}
                        </Button>
                      )}
                      {selectedPendingGigIds.size > 1 && allSameClient && (
                        <Button
                          onClick={() => {
                            setSelectedGigForInvoice(null)
                            setShowCreateDialog(true)
                          }}
                        >
                          <FileText className="h-4 w-4 mr-1" />
                          {t('collectiveInvoiceCount', { count: selectedPendingGigIds.size })}
                        </Button>
                      )}
                    </div>
                    {selectedPendingGigIds.size > 1 && !allSameClient && (
                      <p className="text-sm text-amber-700 dark:text-amber-400">{t('sameClientRequired')}</p>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <Table className="pending-invoices-table table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8"></TableHead>
                        <TableHead className="w-[22%] sm:w-[18%]">{tGig('date')}</TableHead>
                        <TableHead className="w-[30%] sm:w-[22%]">{tGig('clientShort')}</TableHead>
                        <TableHead className="w-[20%] hidden xl:table-cell">{tGig('project')}</TableHead>
                        <TableHead className="w-[20%] sm:w-[15%]">{tGig('fee')}</TableHead>
                        <TableHead className="w-[16%] sm:w-[10%] text-right">{tGig('action')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pendingGigs.map((gig) => (
                        <TableRow key={gig.id}>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              aria-label={`${gig.client_name} · ${gig.project_name || gig.date}`}
                              checked={selectedPendingGigIds.has(gig.id)}
                              onCheckedChange={(checked) => {
                                const newIds = new Set(selectedPendingGigIds)
                                if (checked) {
                                  newIds.add(gig.id)
                                } else {
                                  newIds.delete(gig.id)
                                }
                                setSelectedPendingGigIds(newIds)
                              }}
                            />
                          </TableCell>
                          <TableCell>
                            {/* Compact numeric date on mobile so it fits beside the select checkbox */}
                            <span className="sm:hidden">
                              {gig.total_days > 1 && gig.start_date && gig.end_date
                                ? `${format(parseLocalDate(gig.start_date), 'd/M', { locale: dateLocale })} - ${format(parseLocalDate(gig.end_date), 'd/M yyyy', { locale: dateLocale })}`
                                : format(parseLocalDate(gig.date), 'd/M yyyy', { locale: dateLocale })}
                            </span>
                            <span className="hidden sm:inline">
                              {gig.total_days > 1 && gig.start_date && gig.end_date
                                ? `${format(parseLocalDate(gig.start_date), 'd MMM', { locale: dateLocale })} - ${format(parseLocalDate(gig.end_date), 'd MMM yyyy', { locale: dateLocale })}`
                                : format(parseLocalDate(gig.date), 'PPP', { locale: dateLocale })}
                            </span>
                          </TableCell>
                          <TableCell className="font-medium truncate" title={gig.client_name}>
                            {gig.client_name}
                          </TableCell>
                          <TableCell
                            className="text-muted-foreground truncate hidden xl:table-cell"
                            title={gig.project_name || undefined}
                          >
                            {gig.project_name || '-'}
                          </TableCell>
                          <TableCell className="font-medium">
                            {formatCurrency(gig.fee, gig.currency as SupportedCurrency)}
                            {gig.travel_expense && gig.travel_expense > 0 && (
                              <span className="text-muted-foreground text-sm ml-1">
                                (+{gig.travel_expense.toLocaleString(formatLocale)} {tGig('travelShort')})
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setExternalInvoiceGigs([gig])}
                                title={t('external.hint')}
                                aria-label={t('external.button')}
                              >
                                <FileUp className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  setSelectedGigForInvoice(gig)
                                  setSelectedPendingGigIds(new Set())
                                  setShowCreateDialog(true)
                                }}
                                title={t('createInvoice')}
                              >
                                <FileText className="h-4 w-4 xl:mr-1" />
                                <span className="hidden xl:inline">{t('createInvoice')}</span>
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )
          })()}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" />
                {t('allInvoices', { count: invoices.length })}
              </CardTitle>
              <div className="flex items-center gap-2">
                <Select value={accountantFilter} onValueChange={setAccountantFilter}>
                  <SelectTrigger className="w-auto">
                    <SelectValue placeholder={t('allAccountant')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('allAccountant')}</SelectItem>
                    <SelectItem value="sent">{t('onlySentToAccountant')}</SelectItem>
                    <SelectItem value="not_sent">{t('onlyNotSentToAccountant')}</SelectItem>
                  </SelectContent>
                </Select>
                <div className="relative w-full max-w-xs">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder={`${tc('search')}...`}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9"
                  />
                </div>
              </div>
            </div>
            {selectedIds.size > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
                <span className="text-sm font-medium">{t('selectedCount', { count: selectedIds.size })}</span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm">
                        <CheckCircle2 className="h-4 w-4 mr-1" />
                        {t('sentToAccountant')}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => markSelectedSentToAccountant(true)}>
                        <CheckCircle2 className="h-4 w-4 mr-2 text-green-600" />
                        {t('markSentToAccountant')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => markSelectedSentToAccountant(false)}>
                        <X className="h-4 w-4 mr-2 text-muted-foreground" />
                        {t('unmarkSentToAccountant')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button size="sm" variant="ghost" onClick={clearSelection}>
                    {t('clearSelection')}
                  </Button>
                </div>
              </div>
            )}
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton columns={7} rows={5} />
            ) : invoices.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>{t('noInvoices')}</p>
                <p className="text-sm">{t('noInvoicesHint')}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => setShowCreateDialog(true)}>
                  <Plus className="h-4 w-4 mr-1" />
                  {t('newInvoice')}
                </Button>
              </div>
            ) : (
              <>
                {/* Mobile card view */}
                <div className="lg:hidden space-y-2">
                  {invoices.slice(0, mobileInvoiceLimit).map((invoice) => (
                    <div
                      key={invoice.id}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        selectedIds.has(invoice.id) ? 'bg-primary/5 border-primary/40' : 'bg-card hover:bg-muted/50'
                      }`}
                      onClick={() => {
                        setSelectedInvoice(invoice)
                        setShowEditDialog(true)
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.has(invoice.id)}
                            onCheckedChange={() => toggleSelected(invoice.id)}
                            aria-label={t('selectRow')}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm">#{invoice.invoice_number}</span>
                            <Badge
                              className={`text-xs ${statusConfig[invoice.status as keyof typeof statusConfig]?.color}`}
                            >
                              {t(`status.${invoice.status}`)}
                            </Badge>
                            {invoice.sent_to_accountant_at && (
                              <Badge className="text-xs bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300">
                                {t('sentToAccountant')}
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground truncate mt-0.5">{invoice.client.name}</p>
                          {isSharedMode && invoice.user_id !== currentUserId && (
                            <p className="text-xs text-blue-600 dark:text-blue-400">
                              {getMemberLabel(invoice.user_id)}
                            </p>
                          )}
                        </div>
                        <span className="font-semibold text-sm whitespace-nowrap">
                          {formatCurrency(invoice.total, (invoice.currency || 'SEK') as SupportedCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between mt-2">
                        <div className="text-xs text-muted-foreground">
                          {format(parseLocalDate(invoice.due_date), 'd MMM yyyy', { locale: dateLocale })}
                          {invoice.sent_date && (invoice.status === 'sent' || invoice.status === 'paid') && (
                            <span className="text-muted-foreground ml-1">
                              ·{' '}
                              {t('sentOn', {
                                date: format(parseLocalDate(invoice.sent_date), 'd MMM', { locale: dateLocale }),
                              })}
                            </span>
                          )}
                          {invoice.status === 'overdue' && (
                            <span className="text-red-600 ml-1">
                              {invoice.sent_date &&
                                `· ${t('sentOn', { date: format(parseLocalDate(invoice.sent_date), 'd MMM', { locale: dateLocale }) })} `}
                              · {differenceInDays(new Date(), parseLocalDate(invoice.due_date))}d
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {/* Primary contextual action */}
                          {invoice.status === 'overdue' && !invoice.imported_from_pdf ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11 text-amber-600"
                              aria-label={t('reminder.sendReminder')}
                              title={t('reminder.sendReminder')}
                              onClick={() => {
                                setSelectedInvoice(invoice)
                                setShowReminderDialog(true)
                              }}
                            >
                              <Bell className="h-5 w-5" />
                            </Button>
                          ) : invoice.status !== 'sent' && invoice.status !== 'paid' && !invoice.imported_from_pdf ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11"
                              aria-label={t('sendViaEmail')}
                              title={t('sendViaEmail')}
                              onClick={() => {
                                setSelectedInvoice(invoice)
                                setShowSendDialog(true)
                              }}
                            >
                              <Mail className="h-5 w-5" />
                            </Button>
                          ) : invoice.status === 'sent' ||
                            (invoice.imported_from_pdf && invoice.status === 'overdue') ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11"
                              aria-label={t('markPaid')}
                              title={t('markPaid')}
                              onClick={() => setConfirmPaidInvoice(invoice.id)}
                            >
                              <Check className="h-5 w-5" />
                            </Button>
                          ) : null}
                          {/* Everything else in an overflow menu */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-11 w-11"
                                aria-label={tc('more')}
                                title={tc('more')}
                              >
                                <MoreHorizontal className="h-5 w-5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={() =>
                                  openPdfPreview(invoice.id, invoice.invoice_number, invoice.imported_from_pdf)
                                }
                              >
                                <Eye className="mr-2 h-4 w-4" />
                                {t('previewPdf')}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() =>
                                  downloadInvoicePdf(invoice.id, invoice.invoice_number, invoice.imported_from_pdf)
                                }
                              >
                                <Download className="mr-2 h-4 w-4" />
                                {tc('download')}
                              </DropdownMenuItem>
                              {invoice.status !== 'paid' && invoice.status !== 'sent' && (
                                <DropdownMenuItem onClick={() => setConfirmPaidInvoice(invoice.id)}>
                                  <Check className="mr-2 h-4 w-4" />
                                  {t('markPaid')}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onClick={() => toggleSentToAccountant(invoice)}>
                                <ClipboardList className="mr-2 h-4 w-4" />
                                {invoice.sent_to_accountant_at
                                  ? t('unmarkSentToAccountant')
                                  : t('markSentToAccountant')}
                              </DropdownMenuItem>
                              {invoice.status !== 'sent' &&
                                invoice.status !== 'paid' &&
                                invoice.status !== 'overdue' && (
                                  <DropdownMenuItem onClick={() => handleMarkAsSent(invoice.id)}>
                                    <CheckCircle className="mr-2 h-4 w-4" />
                                    {t('markAsSent')}
                                  </DropdownMenuItem>
                                )}
                              <DropdownMenuItem onClick={() => setLinkGigsInvoice(invoice)}>
                                <Link2 className="mr-2 h-4 w-4" />
                                {t('linkEvents.menu')}
                              </DropdownMenuItem>
                              {!invoice.imported_from_pdf &&
                                (invoice.status === 'sent' ||
                                  invoice.status === 'paid' ||
                                  invoice.status === 'overdue') && (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setSelectedInvoice(invoice)
                                      setShowSendDialog(true)
                                    }}
                                  >
                                    <Mail className="mr-2 h-4 w-4" />
                                    {t('resendInvoice')}
                                  </DropdownMenuItem>
                                )}
                              <DropdownMenuItem
                                className="text-destructive"
                                onClick={() => confirmDeleteInvoice(invoice)}
                              >
                                <Trash2 className="mr-2 h-4 w-4" />
                                {t('deleteInvoice')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                    </div>
                  ))}
                  {invoices.length > mobileInvoiceLimit && (
                    <Button
                      variant="ghost"
                      className="w-full mt-2 text-sm text-muted-foreground"
                      onClick={() => setMobileInvoiceLimit((prev) => prev + 20)}
                    >
                      {t('showMore', { count: invoices.length - mobileInvoiceLimit })}
                    </Button>
                  )}
                </div>

                {/* Desktop table view */}
                <div className="relative hidden lg:block">
                  <div
                    ref={scrollRef}
                    onScroll={handleScroll}
                    className="h-[calc(100vh-13rem)] overflow-auto rounded-md border"
                  >
                    <table className="w-full caption-bottom text-sm table-fixed">
                      <thead className="[&_tr]:border-b sticky top-0 z-10 bg-background">
                        <TableRow>
                          <TableHead className="w-[4%]">
                            <Checkbox
                              checked={allVisibleSelected ? true : someVisibleSelected ? 'indeterminate' : false}
                              onCheckedChange={toggleSelectAllVisible}
                              aria-label={t('selectAll')}
                            />
                          </TableHead>
                          <TableHead className="w-[7%]">{t('invoiceNumberShort')}</TableHead>
                          <TableHead className="w-[19%]">{t('customer')}</TableHead>
                          <TableHead className="w-[12%]">{tGig('date')}</TableHead>
                          <TableHead className="w-[12%]">{t('dueDate')}</TableHead>
                          <TableHead className="w-[11%]">{t('amount')}</TableHead>
                          <TableHead className="w-[9%]">{tGig('status')}</TableHead>
                          <TableHead className="w-[6%] text-center">{t('accountantShort')}</TableHead>
                          <TableHead className="w-[20%] text-right">{tGig('actions')}</TableHead>
                        </TableRow>
                      </thead>
                      <tbody className="[&_tr:last-child]:border-0">
                        {virtualizer.getVirtualItems().length > 0 && (
                          <tr>
                            <td
                              colSpan={9}
                              style={{ height: virtualizer.getVirtualItems()[0].start, padding: 0, border: 'none' }}
                            />
                          </tr>
                        )}
                        {virtualizer.getVirtualItems().map((virtualRow) => {
                          const invoice = invoices[virtualRow.index]
                          return (
                            <TableRow
                              key={invoice.id}
                              data-index={virtualRow.index}
                              ref={virtualizer.measureElement}
                              data-state={selectedIds.has(invoice.id) ? 'selected' : undefined}
                              className="cursor-pointer hover:bg-muted/50 data-[state=selected]:bg-primary/5"
                              onClick={() => {
                                setSelectedInvoice(invoice)
                                setShowEditDialog(true)
                              }}
                            >
                              <TableCell onClick={(e) => e.stopPropagation()}>
                                <Checkbox
                                  checked={selectedIds.has(invoice.id)}
                                  onCheckedChange={() => toggleSelected(invoice.id)}
                                  aria-label={t('selectRow')}
                                />
                              </TableCell>
                              <TableCell className="font-medium">#{invoice.invoice_number}</TableCell>
                              <TableCell>
                                <div>
                                  {invoice.client.name}
                                  {isSharedMode && invoice.user_id !== currentUserId && (
                                    <div className="text-xs text-blue-600 dark:text-blue-400">
                                      {getMemberLabel(invoice.user_id)}
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                {format(parseLocalDate(invoice.invoice_date), 'PPP', {
                                  locale: dateLocale,
                                })}
                              </TableCell>
                              <TableCell>
                                {format(parseLocalDate(invoice.due_date), 'PPP', { locale: dateLocale })}
                              </TableCell>
                              <TableCell className="font-medium">
                                {formatCurrency(invoice.total, (invoice.currency || 'SEK') as SupportedCurrency)}
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-0.5">
                                  <Badge className={statusConfig[invoice.status as keyof typeof statusConfig]?.color}>
                                    {t(`status.${invoice.status}`)}
                                  </Badge>
                                  {invoice.status === 'overdue' ? (
                                    <span className="text-[10px] text-red-600">
                                      {invoice.sent_date &&
                                        `${t('sentOn', { date: format(parseLocalDate(invoice.sent_date), 'd MMM', { locale: dateLocale }) })} · `}
                                      {differenceInDays(new Date(), parseLocalDate(invoice.due_date))}d
                                      {reminderCounts[invoice.id]
                                        ? ` · ${
                                            reminderCounts[invoice.id] === 1
                                              ? t('reminder.oneReminderSent')
                                              : t('reminder.remindersSent', { count: reminderCounts[invoice.id] })
                                          }`
                                        : ''}
                                    </span>
                                  ) : (invoice.status === 'sent' || invoice.status === 'paid') && invoice.sent_date ? (
                                    <span className="text-[10px] text-muted-foreground">
                                      {t('sentOn', {
                                        date: format(parseLocalDate(invoice.sent_date), 'd MMM', {
                                          locale: dateLocale,
                                        }),
                                      })}
                                    </span>
                                  ) : null}
                                </div>
                              </TableCell>
                              <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                                {invoice.sent_to_accountant_at ? (
                                  <button
                                    onClick={() => toggleSentToAccountant(invoice)}
                                    title={t('sentToAccountant')}
                                    className="inline-flex"
                                  >
                                    <CheckCircle2
                                      className="h-4 w-4 text-green-600 dark:text-green-400"
                                      aria-label={t('sentToAccountant')}
                                    />
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => toggleSentToAccountant(invoice)}
                                    title={t('markSentToAccountant')}
                                    className="text-muted-foreground/40 hover:text-muted-foreground"
                                  >
                                    –
                                  </button>
                                )}
                              </TableCell>
                              <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-end gap-1">
                                  {invoice.status !== 'paid' && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => setConfirmPaidInvoice(invoice.id)}
                                      title={t('markPaid')}
                                    >
                                      <Check className="h-4 w-4" />
                                    </Button>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      openPdfPreview(invoice.id, invoice.invoice_number, invoice.imported_from_pdf)
                                    }
                                    title={t('previewPdf')}
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      downloadInvoicePdf(invoice.id, invoice.invoice_number, invoice.imported_from_pdf)
                                    }
                                    title={tc('download')}
                                  >
                                    <Download className="h-4 w-4" />
                                  </Button>
                                  {invoice.status === 'overdue' && !invoice.imported_from_pdf ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setSelectedInvoice(invoice)
                                        setShowReminderDialog(true)
                                      }}
                                      title={t('reminder.sendReminder')}
                                      className="text-amber-600 hover:text-amber-700"
                                    >
                                      <Bell className="h-4 w-4" />
                                    </Button>
                                  ) : invoice.status !== 'sent' &&
                                    invoice.status !== 'paid' &&
                                    !invoice.imported_from_pdf ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setSelectedInvoice(invoice)
                                        setShowSendDialog(true)
                                      }}
                                      title={t('sendViaEmail')}
                                    >
                                      <Mail className="h-4 w-4" />
                                    </Button>
                                  ) : null}
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button variant="ghost" size="sm" aria-label={tc('more')} title={tc('more')}>
                                        <MoreHorizontal className="h-4 w-4" />
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                      <DropdownMenuItem onClick={() => toggleSentToAccountant(invoice)}>
                                        <ClipboardList className="mr-2 h-4 w-4" />
                                        {invoice.sent_to_accountant_at
                                          ? t('unmarkSentToAccountant')
                                          : t('markSentToAccountant')}
                                      </DropdownMenuItem>
                                      {invoice.status !== 'sent' &&
                                        invoice.status !== 'paid' &&
                                        invoice.status !== 'overdue' && (
                                          <DropdownMenuItem onClick={() => handleMarkAsSent(invoice.id)}>
                                            <CheckCircle className="mr-2 h-4 w-4" />
                                            {t('markAsSent')}
                                          </DropdownMenuItem>
                                        )}
                                      <DropdownMenuItem onClick={() => setLinkGigsInvoice(invoice)}>
                                        <Link2 className="mr-2 h-4 w-4" />
                                        {t('linkEvents.menu')}
                                      </DropdownMenuItem>
                                      {!invoice.imported_from_pdf &&
                                        (invoice.status === 'sent' ||
                                          invoice.status === 'paid' ||
                                          invoice.status === 'overdue') && (
                                          <DropdownMenuItem
                                            onClick={() => {
                                              setSelectedInvoice(invoice)
                                              setShowSendDialog(true)
                                            }}
                                          >
                                            <Mail className="mr-2 h-4 w-4" />
                                            {t('resendInvoice')}
                                          </DropdownMenuItem>
                                        )}
                                      <DropdownMenuItem
                                        className="text-destructive"
                                        onClick={() => confirmDeleteInvoice(invoice)}
                                      >
                                        <Trash2 className="mr-2 h-4 w-4" />
                                        {t('deleteInvoice')}
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </div>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                        {virtualizer.getVirtualItems().length > 0 && (
                          <tr>
                            <td
                              colSpan={9}
                              style={{
                                height: virtualizer.getTotalSize() - (virtualizer.getVirtualItems().at(-1)?.end ?? 0),
                                padding: 0,
                                border: 'none',
                              }}
                            />
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {showScrollHint && (
                    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 pointer-events-none animate-bounce">
                      <ChevronDown className="h-5 w-5 text-muted-foreground/40" />
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <ExternalInvoiceDialog
          gigs={externalInvoiceGigs}
          onOpenChange={(open) => {
            if (!open) setExternalInvoiceGigs(null)
          }}
          onSuccess={() => {
            mutateInvoices()
            mutatePendingGigs()
            setSelectedPendingGigIds(new Set())
            document.dispatchEvent(new Event('gig-status-changed'))
          }}
        />
        <LinkGigsDialog
          invoice={linkGigsInvoice}
          onOpenChange={(open) => {
            if (!open) setLinkGigsInvoice(null)
          }}
          onSuccess={() => {
            mutateInvoices()
            mutatePendingGigs()
            document.dispatchEvent(new Event('gig-status-changed'))
          }}
        />
        <CreateInvoiceDialog
          open={showCreateDialog}
          onOpenChange={(open) => {
            setShowCreateDialog(open)
            if (!open) {
              setSelectedGigForInvoice(null)
              setSelectedPendingGigIds(new Set())
            }
          }}
          onSuccess={() => {
            mutateInvoices()
            mutatePendingGigs()
            setSelectedPendingGigIds(new Set())
            document.dispatchEvent(new Event('gig-status-changed'))
          }}
          initialGig={selectedGigForInvoice || undefined}
          initialGigs={
            selectedPendingGigIds.size > 1 ? pendingGigs.filter((g) => selectedPendingGigIds.has(g.id)) : undefined
          }
        />

        <SendInvoiceDialog
          invoice={selectedInvoice}
          open={showSendDialog}
          onOpenChange={(open) => {
            setShowSendDialog(open)
            if (!open) setSelectedInvoice(null)
          }}
          onSuccess={() => mutateInvoices()}
        />

        <EditInvoiceDialog
          invoice={selectedInvoice}
          open={showEditDialog}
          onOpenChange={(open) => {
            setShowEditDialog(open)
            if (!open) setSelectedInvoice(null)
          }}
          onSuccess={() => mutateInvoices()}
          clients={clients}
        />

        <SendReminderDialog
          invoice={selectedInvoice}
          open={showReminderDialog}
          onOpenChange={(open) => {
            setShowReminderDialog(open)
            if (!open) setSelectedInvoice(null)
          }}
          onSuccess={() => mutateInvoices()}
          reminderCount={selectedInvoice ? reminderCounts[selectedInvoice.id] || 0 : 0}
        />

        <ConfirmDialog
          open={deleteConfirmOpen}
          onOpenChange={(open) => {
            setDeleteConfirmOpen(open)
            if (!open) setInvoiceToDelete(null)
          }}
          title={t('deleteInvoice')}
          description={t('deleteInvoiceConfirm', { number: invoiceToDelete?.invoice_number ?? '' })}
          confirmLabel={tc('delete')}
          variant="destructive"
          onConfirm={() => {
            if (invoiceToDelete) {
              deleteInvoice(invoiceToDelete)
            }
            setDeleteConfirmOpen(false)
            setInvoiceToDelete(null)
          }}
        />

        <ConfirmDialog
          open={!!confirmPaidInvoice}
          onOpenChange={(open) => {
            if (!open) setConfirmPaidInvoice(null)
          }}
          title={t('markPaidConfirmTitle')}
          description={t('markPaidConfirmDescription')}
          confirmLabel={t('markPaid')}
          onConfirm={() => {
            if (confirmPaidInvoice) markAsPaid(confirmPaidInvoice)
            setConfirmPaidInvoice(null)
          }}
        />
        <Dialog
          open={pdfPreviewOpen}
          onOpenChange={(open) => {
            setPdfPreviewOpen(open)
            if (!open) {
              if (pdfPreviewDownloadUrl) {
                URL.revokeObjectURL(pdfPreviewDownloadUrl)
                setPdfPreviewDownloadUrl(null)
              }
              setPdfPreviewData(null)
            }
          }}
        >
          <DialogContent
            className="max-w-[100vw] max-h-[100dvh] w-full h-[100dvh] sm:max-w-[700px] sm:h-auto sm:max-h-[90vh] p-0 rounded-none sm:rounded-lg"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">
              {t('invoice')} #{pdfPreviewInvoiceNumber}
            </DialogTitle>
            <div className="relative h-full flex flex-col">
              <div className="absolute top-2 right-2 z-10 flex gap-1">
                {pdfPreviewDownloadUrl && (
                  <a
                    href={pdfPreviewDownloadUrl}
                    download={pdfPreviewFilename}
                    className="p-2 bg-black/50 hover:bg-black/70 rounded-full text-white transition-colors"
                    title={tc('download')}
                  >
                    <Download className="h-5 w-5" />
                  </a>
                )}
                <button
                  onClick={() => setPdfPreviewOpen(false)}
                  className="p-2 bg-black/50 hover:bg-black/70 rounded-full text-white transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {pdfPreviewLoading ? (
                <div className="flex items-center justify-center h-96 sm:h-96 flex-1 sm:flex-none">
                  <Loader2 className="h-8 w-8 animate-spin text-gray-400 dark:text-muted-foreground" />
                </div>
              ) : pdfPreviewData ? (
                <div className="flex-1 sm:flex-none overflow-auto">
                  <PdfViewer data={pdfPreviewData} />
                </div>
              ) : (
                <div className="flex items-center justify-center h-96 text-gray-500 dark:text-muted-foreground">
                  {t('errorLoadingPdf')}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </PageTransition>
  )
}
