'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useNavigationGuard } from 'nextjs-nav-guard'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { categoryLabel, categoryLabelStatic } from '@/lib/expenses/categories'
import { selectableClients } from '@/lib/clients/selectable'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { parseLocalDate, formatYMD, localToday } from '@/lib/dates'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import * as VisuallyHidden from '@radix-ui/react-visually-hidden'
import { Badge } from '@/components/ui/badge'
import { Loader2, Plus, Trash2, Receipt } from 'lucide-react'
import { toast } from 'sonner'
import { readPendingInvoice, writePendingInvoice, clearPendingInvoice, type InvoiceSaveAttempt } from '@/lib/invoices/pending-save'
import { InvoicePreview } from './invoice-preview'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { getRate, formatCurrency, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import { convertInvoiceLines } from '@/lib/invoices/convert-lines'
import { reconcileGigLines } from '@/lib/invoices/reconcile-gig-lines'
import { invoiceExpenseAmount } from '@/lib/invoices/expense-amount'
import { currencyTotals } from '@/lib/currency/totals'
import { shouldReverseCharge } from '@/lib/country-config'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'

type GigExpense = {
  id: string
  supplier: string
  amount: number
  amount_base: number | null
  currency?: string | null
  category: string | null
  notes: string | null
}

type InitialGig = {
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
  invoice_notes?: string | null
  expenses?: GigExpense[]
  currency?: string
}

type CreateInvoiceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  initialGig?: InitialGig
  initialGigs?: InitialGig[]
}

type Client = {
  archived_at: string | null
  id: string
  name: string
  org_number: string | null
  address: string | null
  payment_terms: number | null
  reference_person: string | null
  invoice_language: string | null
  country_code: string | null
  vat_number: string | null
}
type Gig = {
  id: string
  date: string
  fee: number | null
  travel_expense: number | null
  client: { name: string }
  gig_type: { vat_rate: number }
}
type GigType = { id: string; name: string; name_en: string | null; vat_rate: number }
type CompanySettings = {
  company_name: string
  org_number: string
  address: string
  email: string
  phone: string
  bank_account: string
  vat_registration_number: string | null
  late_payment_interest_text: string | null
  country_code: string | null
  bankgiro: string | null
  iban: string | null
  bic: string | null
}

type InvoiceLine = {
  description: string
  amount: string
  gig_type_id: string
  sourceGigId?: string
  expenseId?: string // Track which expense this line came from
}

function findGigType(types: GigType[], ...names: string[]) {
  return types.find((t) =>
    names.some((n) => t.name.toLowerCase() === n.toLowerCase() || t.name_en?.toLowerCase() === n.toLowerCase()),
  )
}

export function CreateInvoiceDialog({
  open,
  onOpenChange,
  onSuccess,
  initialGig,
  initialGigs,
}: CreateInvoiceDialogProps) {
  const t = useTranslations('invoice')
  const tc = useTranslations('common')
  const tg = useTranslations('gig')
  const te = useTranslations('expense')
  const { canCreateInvoice, limits, usage, hasHadSubscription, loading: planLoading, loadError, refresh } = useSubscription()
  const formatLocale = useFormatLocale()
  const [loading, setLoading] = useState(false)
  const [clients, setClients] = useState<Client[]>([])
  const [, setCompletedGigs] = useState<Gig[]>([])
  const [gigTypes, setGigTypes] = useState<GigType[]>([])
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null)
  const [nextInvoiceNumber, setNextInvoiceNumber] = useState<number>(46)
  const [formData, setFormData] = useState({
    client_id: '',
    invoice_date: localToday(),
    payment_terms: '30',
    reference_person: '',
    notes: '',
  })
  const [lines, setLines] = useState<InvoiceLine[]>([{ description: '', amount: '', gig_type_id: '' }])
  const [selectedGigIds, setSelectedGigIds] = useState<Set<string>>(new Set())
  const [clientGigs, setClientGigs] = useState<InitialGig[]>([])
  const [initialSourcesActive, setInitialSourcesActive] = useState(true)
  const clientGigRequest = useRef(0)
  const invalidateClientGigs = useCallback(() => { clientGigRequest.current++ }, [])
  const [clientGigsError, setClientGigsError] = useState(false)
  const [clientGigsLoading, setClientGigsLoading] = useState(false)
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(null)
  const supabase = createClient()
  const initializedRef = useRef(false)
  const saveAttempt = useRef<InvoiceSaveAttempt | null>(null)
  const [pendingSave, setPendingSave] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [pendingClient, setPendingClient] = useState<string | null>(null)
  const [convertingReceipt, setConvertingReceipt] = useState(false)
  const [initializationError, setInitializationError] = useState(false)
  const [initializationAttempt, setInitializationAttempt] = useState(0)
  const attemptOwner = useRef<string | null>(null)
  const [checkingAttempt, setCheckingAttempt] = useState(true)
  const [recoveredAttempt, setRecoveredAttempt] = useState<InvoiceSaveAttempt | null>(null)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setCheckingAttempt(true)
    void supabase.auth.getUser().then(({data,error}) => {
      if (cancelled) return
      if (error || !data.user) throw new Error('Authentication unavailable')
      const restored = readPendingInvoice(sessionStorage, data.user.id)
      attemptOwner.current = data.user.id
      saveAttempt.current = restored
      setRecoveredAttempt(restored)
      setPendingSave(!!restored)
      setCheckingAttempt(false)
    }).catch(() => { if (!cancelled) toast.error(t('pendingSaveUnavailable')) })
    return () => { cancelled = true }
  }, [open, supabase, t])
  const operationPending = pendingSave || loading || convertingReceipt
  const navigationGuard = useNavigationGuard({ enabled: open && (dirty || operationPending) })

  function resetDraft() {
    clientGigRequest.current++
    setClientGigsLoading(false)
    setClientGigsError(false)
    setDirty(false)
    setDiscardOpen(false)
    setPendingClient(null)
    setFormData({ client_id: '', invoice_date: localToday(), payment_terms: '30', reference_person: '', notes: '' })
    setLines([{ description: '', amount: '', gig_type_id: '' }])
    setSelectedGigIds(new Set())
    setClientGigs([])
    setCurrencyOverride(null)
  }
  function requestClose(next: boolean) {
    if (next) { onOpenChange(true); return }
    if (operationPending) return
    if (dirty) { setDiscardOpen(true); return }
    resetDraft()
    onOpenChange(false)
  }
  function applyClient(value: string) {
    const client = clients.find(c => c.id === value)
    setDirty(true)
    setFormData(previous => ({ ...previous, client_id: value,
      payment_terms: client?.payment_terms?.toString() || '30', reference_person: client?.reference_person || '' }))
    setInitialSourcesActive(false)
    setSelectedGigIds(new Set())
    setLines([{ description: '', amount: '', gig_type_id: '' }])
    void loadClientGigs(value)
    setPendingClient(null)
  }
  function requestClient(value: string) {
    if (value === formData.client_id || operationPending) return
    const hasContent = lines.some(line => line.description.trim() || line.amount.trim() || line.gig_type_id) || !!formData.reference_person
    if (hasContent) { setPendingClient(value); return }
    applyClient(value)
  }

  // Calculate due date
  const dueDate = useMemo(() => {
    const date = parseLocalDate(formData.invoice_date)
    date.setDate(date.getDate() + parseInt(formData.payment_terms || '30'))
    return formatYMD(date)
  }, [formData.invoice_date, formData.payment_terms])

  // Get selected client for preview
  const selectedClient = useMemo(() => {
    return clients.find((c) => c.id === formData.client_id) || null
  }, [clients, formData.client_id])

  // The company's base currency is the accounting currency (fee_base/total_base
  // are denominated in it). Use it — not the country's default currency.
  const { code: companyCurrency } = useBaseCurrency()

  // Use gig currency if all selected gigs share the same currency, otherwise company default
  const invoiceCurrency = useMemo(() => {
    const selectedGigs = clientGigs.filter((g) => selectedGigIds.has(g.id))
    if (selectedGigs.length === 0) return companyCurrency
    const currencies = new Set(selectedGigs.map((g) => g.currency || companyCurrency))
    if (currencies.size === 1) return currencies.values().next().value!
    return companyCurrency
  }, [clientGigs, selectedGigIds, companyCurrency])

  const effectiveCurrency = (currencyOverride || invoiceCurrency) as SupportedCurrency

  // Auto-detect reverse charge
  const isReverseCharge = useMemo(() => {
    if (!selectedClient?.country_code || !companySettings?.country_code) return false
    return shouldReverseCharge(companySettings.country_code, selectedClient.country_code)
  }, [selectedClient, companySettings])

  const hasMissingLineType = lines.some((line) => !gigTypes.some((type) => type.id === line.gig_type_id))

  useEffect(() => {
    if (!open || !hasMissingLineType) toast.dismiss('invoice-line-type-required')
  }, [open, hasMissingLineType])

  // Calculate totals for preview
  const { previewLines, subtotal, vatAmount, total, primaryVatRate } = useMemo(() => {
    const linesWithVat = lines.map((line) => {
      const amount = parseFloat(line.amount) || 0
      const gigType = gigTypes.find((t) => t.id === line.gig_type_id)
      const vatRate = gigType?.vat_rate || 0
      return {
        description: line.description,
        amount,
        vat_rate: vatRate,
      }
    })

    const subtotal = Math.round(linesWithVat.reduce((sum, l) => sum + l.amount, 0) * 100) / 100
    // If reverse charge, VAT is 0
    const vatAmount = isReverseCharge
      ? 0
      : Math.round(linesWithVat.reduce((sum, l) => sum + (l.amount * l.vat_rate) / 100, 0) * 100) / 100
    const total = Math.round((subtotal + vatAmount) * 100) / 100
    const primaryVatRate = isReverseCharge ? 0 : linesWithVat.find((l) => l.vat_rate > 0)?.vat_rate || 25

    return { previewLines: linesWithVat, subtotal, vatAmount, total, primaryVatRate }
  }, [lines, gigTypes, isReverseCharge])

  useEffect(() => {
    if (open) {
      setInitialSourcesActive(true)
      setDirty(false)
      setDiscardOpen(false)
      setPendingClient(null)
      initializedRef.current = false
      setInitializationError(false)
      setConvertingReceipt(false)

      async function loadClients() {
        const { data } = await supabase
          .from('clients')
          .select(
            'id, name, org_number, address, payment_terms, reference_person, invoice_language, country_code, vat_number, archived_at',
          )
          .order('name')
        setClients(data || [])
      }

      async function loadCompletedGigs() {
        const { data } = await supabase
          .from('gigs')
          .select(
            `
            id,
            date,
            fee,
            travel_expense,
            client:clients(name),
            gig_type:gig_types(vat_rate)
          `,
          )
          .in('status', ['accepted', 'completed'])
          .order('date', { ascending: false })
        setCompletedGigs((data || []) as unknown as Gig[])
      }

      async function loadGigTypes() {
        const { data } = await supabase.from('gig_types').select('id, name, name_en, vat_rate').order('name')
        setGigTypes(data || [])
      }

      async function loadCompanySettings() {
        const { data: membership } = await supabase.from('company_members').select('company_id').limit(1).single()
        if (membership) {
          const { data } = await supabase
            .from('companies')
            .select(
              'company_name, org_number, address, email, phone, bank_account, bankgiro, iban, bic, vat_registration_number, late_payment_interest_text, country_code',
            )
            .eq('id', membership.company_id)
            .single()
          setCompanySettings(data)
        }
      }

      async function loadNextInvoiceNumber() {
        const { data } = await supabase
          .from('invoices')
          .select('invoice_number')
          .order('invoice_number', { ascending: false })
          .limit(1)
          .single()

        const maxExisting = data?.invoice_number || 0
        setNextInvoiceNumber(maxExisting + 1)
      }

      loadClients()
      loadCompletedGigs()
      loadGigTypes()
      loadNextInvoiceNumber()
      loadCompanySettings()
    }
    return invalidateClientGigs
  }, [open, supabase, invalidateClientGigs])

  // Receipts linked to a gig become their own invoice line (amount incl. VAT, on the Expenses type)
  const expenseLine = useCallback(
    async (expense: GigExpense, targetCurrency: string = effectiveCurrency): Promise<InvoiceLine> => {
      const expenseType = findGigType(gigTypes, 'Utgifter', 'Expenses')
      // Line text follows the client's invoice language, like the rest of the invoice
      const lang = clients.find((c) => c.id === formData.client_id)?.invoice_language === 'en' ? 'en' : 'sv'
      const category = expense.category ? categoryLabelStatic(expense.category, lang) : te('expense')
      const details = expense.notes ? `${expense.supplier} - ${expense.notes}` : expense.supplier
      return {
        description: `${category}: ${details}`,
        amount: String(await invoiceExpenseAmount(expense, targetCurrency, companyCurrency, (from,to)=>getRate(from as SupportedCurrency,to as SupportedCurrency,formData.invoice_date))),
        gig_type_id: expenseType?.id || '',
        expenseId: expense.id,
      }
    },
    [gigTypes, te, clients, formData.client_id, formData.invoice_date, effectiveCurrency, companyCurrency],
  )

  const buildLinesFromGigs = useCallback(
    (gigs: InitialGig[], clientId = formData.client_id): InvoiceLine[] => {
      const client = clients.find((c) => c.id === clientId)
      const useEnglish = client?.invoice_language === 'en'
      const invoiceLang = client?.invoice_language || 'sv'
      // Format dates matching the PDF output: sv → yyyy-MM-dd, en → dd/MM/yyyy
      const fmtDate = (dateStr: string) => {
        const d = parseLocalDate(dateStr)
        const y = d.getFullYear()
        const m = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        if (invoiceLang === 'en') return `${day}/${m}/${y}`
        return `${y}-${m}-${day}`
      }
      const newLines: InvoiceLine[] = []
      for (const gig of gigs) {
        let dateDescription: string
        if (gig.total_days > 1 && gig.start_date && gig.end_date) {
          dateDescription = `${fmtDate(gig.start_date)} - ${fmtDate(gig.end_date)} (${gig.total_days} ${tc('days')})`
        } else {
          dateDescription = fmtDate(gig.date)
        }

        const typeName = useEnglish && gig.gig_type_name_en ? gig.gig_type_name_en : gig.gig_type_name
        newLines.push({
          description: gig.project_name
            ? `${typeName} - ${gig.project_name} - ${dateDescription}`
            : `${typeName} - ${dateDescription}`,
          sourceGigId: gig.id,
          amount: gig.fee.toString(),
          gig_type_id: gig.gig_type_id,
        })

        if (gig.travel_expense && gig.travel_expense > 0) {
          const konsertType = findGigType(gigTypes, 'Konsert', 'Concert')
          newLines.push({
            description: `${tg('travelExpense')} - ${dateDescription}`,
            sourceGigId: gig.id,
            amount: gig.travel_expense.toString(),
            gig_type_id: konsertType?.id || gig.gig_type_id,
          })
        }
      }
      return newLines.length > 0 ? newLines : [{ description: '', amount: '', gig_type_id: '' }]
    },
    [clients, formData.client_id, tc, tg, gigTypes],
  )

  // Auto-populate form when initialGig or initialGigs are provided (once per dialog open)
  useEffect(() => {
    if (!open || !initialSourcesActive || gigTypes.length === 0 || initializedRef.current) return

    const gigs = initialGigs || (initialGig ? [initialGig] : null)
    if (!gigs || gigs.length === 0) return

    const firstGig = gigs[0]
    const client = clients.find(c => c.id === firstGig.client_id)
    if (!client) return
    let cancelled = false
    let finished = false
    initializedRef.current = true
    setInitializationError(false)
    setConvertingReceipt(true)
    const invoiceDate = localToday()
    const currencies = new Set(gigs.map(g => g.currency || companyCurrency))
    const targetCurrency = currencies.size === 1 ? [...currencies][0] : companyCurrency
    void Promise.all(gigs.map(gig => convertInvoiceLines(
      buildLinesFromGigs([gig], firstGig.client_id), gig.currency || companyCurrency, targetCurrency,
      (from, to) => getRate(from as SupportedCurrency, to as SupportedCurrency, invoiceDate),
    ))).then(groups => {
      if (cancelled) return
      finished = true
      setFormData({
        client_id: firstGig.client_id, invoice_date: invoiceDate,
        payment_terms: firstGig.client_payment_terms.toString(),
        reference_person: client.reference_person || '',
        notes: gigs.map(g => g.invoice_notes).filter(Boolean).join('\n'),
      })
      setSelectedGigIds(new Set(gigs.map(g => g.id)))
      setClientGigs(gigs)
      setLines(groups.flat())
      setCurrencyOverride(targetCurrency)
    }).catch(() => {
      if (!cancelled) { finished = true; setInitializationError(true) }
    }).finally(() => { if (!cancelled) setConvertingReceipt(false) })
    return () => { cancelled = true; if (!finished) initializedRef.current = false }
  }, [open, initialSourcesActive, initialGig, initialGigs, gigTypes, clients, buildLinesFromGigs, companyCurrency, initializationAttempt])

  async function loadClientGigs(clientId: string) {
    const request = ++clientGigRequest.current
    setClientGigs([])
    setClientGigsError(false)
    setClientGigsLoading(true)
    try {
    // Gigs already invoiced — via the junction table AND the legacy gig_id link.
    const [{ data: linkedGigs, error: linkedError }, { data: legacyLinked, error: legacyError }] = await Promise.all([
      supabase.from('invoice_gigs').select('gig_id'),
      supabase.from('invoices').select('gig_id').not('gig_id', 'is', null),
    ])
    if (request !== clientGigRequest.current) return
    if (linkedError || legacyError) throw linkedError || legacyError
    const linkedGigIds = new Set<string>([
      ...(linkedGigs || []).map((g: { gig_id: string }) => g.gig_id),
      ...(legacyLinked || []).map((i: { gig_id: string | null }) => i.gig_id).filter((id): id is string => !!id),
    ])

    const { data, error } = await supabase
      .from('gigs')
      .select(
        `
        id, fee, travel_expense, date, start_date, end_date, total_days,
        project_name, invoice_notes, client_id, currency,
        client:clients(name, payment_terms),
        gig_type:gig_types(id, name, name_en, vat_rate),
        expenses(id,supplier,amount,amount_base,currency,category,notes)
      `,
      )
      .eq('client_id', clientId)
      .eq('status', 'completed')
      .not('fee', 'is', null)
      .order('date', { ascending: false })

    if (request !== clientGigRequest.current) return
    if (error) throw error
    const gigs: InitialGig[] = (data || [])
      .filter((g) => !linkedGigIds.has(g.id))
      .map((g) => {
        const client = g.client
        const gigType = g.gig_type as unknown as {
          id: string
          name: string
          name_en: string | null
          vat_rate: number
        } | null
        return {
          id: g.id,
          fee: g.fee!,
          travel_expense: g.travel_expense,
          date: g.date,
          start_date: g.start_date,
          end_date: g.end_date,
          total_days: g.total_days || 1,
          project_name: g.project_name,
          invoice_notes: g.invoice_notes || null,
          client_id: g.client_id!,
          client_name: client?.name || '',
          gig_type_id: gigType?.id || '',
          gig_type_name: gigType?.name || '',
          gig_type_name_en: gigType?.name_en || null,
          gig_type_vat_rate: gigType?.vat_rate ?? 25,
          client_payment_terms: client?.payment_terms || 30,
          currency: g.currency || undefined,
          expenses: g.expenses || [],
        }
      })

    setClientGigs(gigs)
    } catch {
      if (request === clientGigRequest.current) setClientGigsError(true)
    } finally {
      if (request === clientGigRequest.current) setClientGigsLoading(false)
    }
  }

  async function toggleGig(gig: InitialGig) {
    if (loading || pendingSave || convertingReceipt) return
    const newIds = new Set(selectedGigIds)
    const adding = !newIds.has(gig.id)
    if (adding) newIds.add(gig.id)
    else newIds.delete(gig.id)
    const hasExistingAmounts = lines.some(line => line.amount.trim() !== '')
    const targetCurrency = adding && !selectedGigIds.size && !hasExistingAmounts && !currencyOverride
      ? gig.currency || companyCurrency
      : effectiveCurrency
    setConvertingReceipt(true)
    try {
      const added = adding ? await convertInvoiceLines(
        buildLinesFromGigs([gig]), gig.currency || companyCurrency, targetCurrency,
        (from, to) => getRate(from as SupportedCurrency, to as SupportedCurrency, formData.invoice_date),
      ) : []
      setDirty(true)
      setLines(current => reconcileGigLines(current, newIds, added))
      setCurrencyOverride(targetCurrency)
      setSelectedGigIds(newIds)
      const selectedGigs = clientGigs.filter(g => newIds.has(g.id))
      const combinedNotes = selectedGigs.map(g => g.invoice_notes).filter(Boolean).join('\n')
      const previousGeneratedNotes = clientGigs.filter(g => selectedGigIds.has(g.id))
        .map(g => g.invoice_notes).filter(Boolean).join('\n')
      setFormData(prev => ({ ...prev, notes: prev.notes === previousGeneratedNotes ? combinedNotes : prev.notes }))
    } catch { toast.error(t('invoiceConversionError')) }
    finally { setConvertingReceipt(false) }
  }

  async function changeInvoiceCurrency(next: string) {
    if (loading || pendingSave || convertingReceipt) return
    setConvertingReceipt(true)
    try {
      const converted = await convertInvoiceLines(lines, effectiveCurrency, next,
        (from, to) => getRate(from as SupportedCurrency, to as SupportedCurrency, formData.invoice_date))
      setDirty(true)
      setLines(converted)
      setCurrencyOverride(next)
    } catch { toast.error(t('invoiceConversionError')) }
    finally { setConvertingReceipt(false) }
  }

  function addLine() {
    setDirty(true)
    const defaultType = findGigType(gigTypes, 'Undervisning', 'Teaching')
    setLines([...lines, { description: '', amount: '', gig_type_id: defaultType?.id || '' }])
  }

  function removeLine(index: number) {
    setDirty(true)
    setLines(lines.filter((_, i) => i !== index))
  }

  function updateLine(index: number, field: keyof InvoiceLine, value: string) {
    setDirty(true)
    const newLines = [...lines]
    newLines[index] = { ...newLines[index], [field]: value }
    setLines(newLines)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading || convertingReceipt || checkingAttempt || initializationError) return
    if (saveAttempt.current) { await persistAttempt(); return }
    if (!canCreateInvoice) return
    if (!formData.client_id) {
      toast.error(t('clientRequired'))
      return
    }

    if (hasMissingLineType) {
      toast.error(t('lineTypeRequired'), { id: 'invoice-line-type-required' })
      return
    }

    // Save reference_person_override if different from client default
    const client = clients.find((c) => c.id === formData.client_id)

    // Reverse charge requires the customer's VAT number — without it, the
    // invoice is non-compliant (EU rules require the VAT number on the PDF).
    if (isReverseCharge && !client?.vat_number) {
      toast.error(t('reverseChargeRequiresVatNumber'))
      return
    }

    setLoading(true)
    const referencePersonOverride =
      formData.reference_person !== (client?.reference_person || '') ? formData.reference_person || null : null

    // Convert to base currency if invoice is in a different currency
    let exchangeRate = 1.0
    let totalBase = total
    if (effectiveCurrency !== companyCurrency) {
      try {
        exchangeRate = await getRate(effectiveCurrency, companyCurrency as SupportedCurrency, formData.invoice_date)
        totalBase = Math.round(total * exchangeRate * 100) / 100
      } catch (err) {
        console.error('Exchange rate fetch failed:', err)
        toast.error(t('exchangeRateError') || 'Could not fetch exchange rate')
        setLoading(false)
        return
      }
    }

    saveAttempt.current = {
      p_request_id: crypto.randomUUID(),
      p_invoice: {
        client_id: formData.client_id, invoice_date: formData.invoice_date, due_date: dueDate,
        subtotal, vat_rate: primaryVatRate, vat_amount: vatAmount, total,
        total_base: totalBase, currency: effectiveCurrency, exchange_rate: exchangeRate,
        reference_person_override: referencePersonOverride, notes: formData.notes || null,
        reverse_charge: isReverseCharge, customer_vat_number: isReverseCharge ? client?.vat_number || null : null,
      },
      p_lines: previewLines.map((line, index) => ({...line, sort_order:index})),
      p_gig_ids: Array.from(selectedGigIds),
    }
    try {
      if (!attemptOwner.current) throw new Error('Missing invoice owner')
      writePendingInvoice(sessionStorage, attemptOwner.current, saveAttempt.current)
    } catch {
      saveAttempt.current = null
      setLoading(false)
      toast.error(t('pendingSaveUnavailable'))
      return
    }
    await persistAttempt()
  }

  async function persistAttempt() {
    if (!saveAttempt.current) return
    setLoading(true)
    setPendingSave(true)
    try {
      const {data, error} = await supabase.rpc('create_invoice_with_lines', saveAttempt.current)
      if (error || !data) {
        // Confirmed database rejection rolls back the transaction. Unknown
        // transport outcomes retain the exact payload and key for retry.
        if (error && /^(22|23|42501|P000[1234])/.test(error.code)) {
          if (attemptOwner.current) clearPendingInvoice(sessionStorage, attemptOwner.current)
          saveAttempt.current = null
          setRecoveredAttempt(null)
          setPendingSave(false)
        }
        toast.error(t('couldNotCreateInvoice') + ': ' + (error?.message || t('retryUncertainSave')))
        return
      }
      if (attemptOwner.current) clearPendingInvoice(sessionStorage, attemptOwner.current)
      saveAttempt.current = null
      setRecoveredAttempt(null)
      setPendingSave(false)
    setDirty(false)
    setLoading(false)
    setFormData({
      client_id: '',
      invoice_date: localToday(),
      payment_terms: '30',
      reference_person: '',
      notes: '',
    })
    setLines([{ description: '', amount: '', gig_type_id: '' }])
    setSelectedGigIds(new Set())
    setClientGigs([])
    setCurrencyOverride(null)
    onSuccess()
    onOpenChange(false)
    } catch { toast.error(t('retryUncertainSave')) }
    finally { setLoading(false) }
  }

  const confirmations = <>
    <ConfirmDialog open={navigationGuard.active} onOpenChange={next => { if (!next) navigationGuard.reject() }}
      title={t('discardEditTitle')} description={t(operationPending ? 'invoiceOperationInProgress' : 'discardEditDescription')}
      confirmLabel={t('discardEdit')} cancelLabel={t('keepEditingInvoice')} confirmDisabled={operationPending}
      onConfirm={() => { resetDraft(); navigationGuard.accept() }} />
    <ConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen}
      title={t('discardEditTitle')} description={t('discardEditDescription')}
      confirmLabel={t('discardEdit')} cancelLabel={t('keepEditingInvoice')} confirmDisabled={operationPending}
      onConfirm={() => { resetDraft(); onOpenChange(false) }} />
    <ConfirmDialog open={pendingClient !== null} onOpenChange={next => { if (!next) setPendingClient(null) }}
      title={t('changeInvoiceClientTitle')}
      description={t('changeInvoiceClientDescription')}
      confirmLabel={t('changeInvoiceClientConfirm')} cancelLabel={tc('cancel')} confirmDisabled={operationPending}
      onConfirm={() => { if (pendingClient) applyClient(pendingClient) }} />
  </>

  if (recoveredAttempt && pendingSave) {
    const savedHeader = recoveredAttempt.p_invoice as { total?: number; currency?: string }
    return <><Dialog open={open} onOpenChange={() => {}}>
      <DialogContent aria-describedby="invoice-recovery-description">
        <DialogTitle>{t('resumeSave')}</DialogTitle>
        <p id="invoice-recovery-description">{t('retryUncertainSave')}</p>
        <p className="font-semibold">{savedHeader.total} {savedHeader.currency}</p>
        <Button disabled={loading} onClick={() => void persistAttempt()}>{loading ? t('saving') : t('retrySave')}</Button>
      </DialogContent>
    </Dialog>{confirmations}</>
  }

  const invoicePreview = (
    <InvoicePreview
                  company={companySettings ?? null}
                  client={
                    selectedClient
                      ? {
                          name: selectedClient.name,
                          org_number: selectedClient.org_number,
                          address: selectedClient.address,
                          payment_terms: selectedClient.payment_terms ?? undefined,
                        }
                      : null
                  }
                  invoiceNumber={nextInvoiceNumber}
                  invoiceDate={formData.invoice_date}
                  dueDate={dueDate}
                  lines={previewLines}
                  subtotal={subtotal}
                  vatAmount={vatAmount}
                  total={total}
                  primaryVatRate={primaryVatRate}
                  referencePerson={formData.reference_person}
                  notes={formData.notes}
                  reverseCharge={isReverseCharge}
                  locale={selectedClient?.invoice_language || undefined}
                  currency={effectiveCurrency}
                />
  )

  return (
    <><Dialog open={open} onOpenChange={requestClose}>
      <DialogContent
        className="sm:max-w-[1300px] max-h-[90vh] p-0 gap-0 overflow-hidden w-[calc(100vw-2rem)]"
        aria-describedby={undefined}
      >
        <VisuallyHidden.Root asChild>
          <DialogTitle>{t('newInvoice')}</DialogTitle>
        </VisuallyHidden.Root>
        <form onChange={() => setDirty(true)} onSubmit={handleSubmit} className="flex min-w-0 flex-col lg:flex-row h-full">
          {/* Preview Section - Left (hidden on mobile) */}
          <div className="hidden lg:flex w-[360px] xl:w-[450px] shrink-0 max-h-[90vh] overflow-y-auto bg-muted/30 p-6 border-r flex-col">
            <div className="text-sm font-medium text-muted-foreground mb-3">{t('preview')}</div>
            <div className="flex-1 flex items-start justify-center">
              <div className="w-full">
                {invoicePreview}
              </div>
            </div>
          </div>

          {/* Form Section - Right */}
          <div className="min-w-0 flex-1 flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="px-6 py-4 border-b">
              <h2 className="text-lg font-semibold">{t('newInvoice')}</h2>
              <p className="text-sm text-muted-foreground">
                {t('invoiceNumber')} #{nextInvoiceNumber}
              </p>
            </div>

            {/* Scrollable Content */}
            <div className="min-w-0 flex-1 overflow-y-auto px-6 py-4">
              {initializationError && <div role="alert" className="mb-4 rounded-lg border p-3 space-y-2">
                <p className="text-sm">{t('initialConversionError')}</p>
                <Button type="button" variant="outline" onClick={() => {
                  initializedRef.current = false
                  setInitializationAttempt(value => value + 1)
                }}>{t('retryInitialConversion')}</Button>
              </div>}
              <fieldset disabled={loading || pendingSave || convertingReceipt || initializationError} className="min-w-0 w-full space-y-5">
                <details className="lg:hidden rounded-lg border bg-muted/20 p-3">
                  <summary className="cursor-pointer text-sm font-medium py-1">{t('preview')}</summary>
                  <div className="pt-3">{invoicePreview}</div>
                </details>
                {/* Kund */}
                <div className="space-y-2">
                  <Label>
                    {t('customer')} <span className="text-destructive">*</span>
                  </Label>
                  <Select
                    value={formData.client_id}
                    onValueChange={requestClient}
                    required
                  >
                    <SelectTrigger className="truncate" aria-label={t('customer')}>
                      <SelectValue placeholder={t('selectClient')} />
                    </SelectTrigger>
                    <SelectContent>
                      {selectableClients(clients, [formData.client_id, ...(initialSourcesActive ? [initialGig?.client_id, ...(initialGigs || []).map(g=>g.client_id)] : [])]).map((client) => (
                        <SelectItem key={client.id} value={client.id}>
                          {client.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isReverseCharge && (
                    <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                      <span className="text-xs font-medium">{t('reverseChargeNotice')}</span>
                    </div>
                  )}
                </div>

                {/* Uppdrag att fakturera */}
                {clientGigsLoading && <p role="status" className="text-sm text-muted-foreground">{t('loadingClientGigs')}</p>}
                {clientGigsError && <div role="alert" className="rounded-lg border p-3 text-sm space-y-2">
                  <p>{t('clientGigsLoadFailed')}</p>
                  <Button type="button" variant="outline" onClick={() => void loadClientGigs(formData.client_id)}>{t('retryClientGigs')}</Button>
                </div>}
                {clientGigs.length > 0 && (
                  <div className="space-y-2">
                    <Label>{t('gigsToInvoice')}</Label>
                    <div className="space-y-1.5 border rounded-lg p-3 bg-muted/30">
                      {clientGigs.map((gig) => {
                        const isSelected = selectedGigIds.has(gig.id)
                        const dateStr =
                          gig.total_days > 1 && gig.start_date && gig.end_date
                            ? `${parseLocalDate(gig.start_date).toLocaleDateString(formatLocale)} - ${parseLocalDate(gig.end_date).toLocaleDateString(formatLocale)}`
                            : parseLocalDate(gig.date).toLocaleDateString(formatLocale)
                        return (
                          <label
                            htmlFor={`invoice-gig-${gig.id}`}
                            key={gig.id}
                            className={`flex items-center gap-2 p-2 rounded text-sm cursor-pointer transition-colors ${
                              isSelected ? 'bg-primary/10 border border-primary/20' : 'hover:bg-muted/50'
                            }`}
                          >
                            <Checkbox
                              id={`invoice-gig-${gig.id}`}
                              checked={isSelected}
                              onCheckedChange={() => toggleGig(gig)}
                            />
                            <div className="flex-1 min-w-0">
                              <span className="font-medium">
                                {gig.gig_type_name}
                                {gig.project_name && ` - ${gig.project_name}`}
                              </span>
                              <span className="text-muted-foreground ml-2">{dateStr}</span>
                            </div>
                            <span className="font-medium shrink-0">
                              {formatCurrency(
                                gig.fee,
                                (gig.currency || companyCurrency) as SupportedCurrency,
                                formatLocale,
                              )}
                            </span>
                          </label>
                        )
                      })}
                      {selectedGigIds.size > 0 && (
                        <div className="pt-2 border-t mt-1 text-sm text-muted-foreground flex justify-between">
                          <span>{t('gigsSelected', { count: selectedGigIds.size })}</span>
                          <span className="font-medium">
                            {currencyTotals(clientGigs.filter(g => selectedGigIds.has(g.id))
                              .map(g => ({ amount: g.fee + (g.travel_expense || 0), currency: g.currency || companyCurrency })))
                              .map(({ amount, currency }) => `${amount.toLocaleString(formatLocale)} ${currency}`).join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Datum */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>{t('invoiceDate')}</Label>
                    <Input
                      type="date"
                      value={formData.invoice_date}
                      onChange={(e) => setFormData({ ...formData, invoice_date: e.target.value })}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('paymentTermsDays')}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={formData.payment_terms}
                      onChange={(e) => setFormData({ ...formData, payment_terms: e.target.value })}
                      required
                    />
                  </div>
                </div>

                {/* Er referens */}
                <div className="space-y-2">
                  <Label>{t('yourReference')}</Label>
                  <Input
                    placeholder={t('contactPersonPlaceholder')}
                    value={formData.reference_person}
                    onChange={(e) => setFormData({ ...formData, reference_person: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">{t('referencePrefilledHint')}</p>
                </div>

                {/* Valuta */}
                <div className="space-y-2">
                  <Label>{tc('currency')}</Label>
                  <Select value={effectiveCurrency} onValueChange={(value) => void changeInvoiceCurrency(value)}>
                    <SelectTrigger aria-label={tc('currency')} className="w-[120px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Fakturarader */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>{t('invoiceLines')}</Label>
                    <Button type="button" variant="outline" size="sm" onClick={addLine}>
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      {t('row')}
                    </Button>
                  </div>

                  {hasMissingLineType && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{t('lineTypeRequired')}</p>}
                  <div className="space-y-2">
                    {lines.map((line, index) => (
                      <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:flex gap-2 items-center">
                        <Input
                          className="col-span-3 min-w-0 sm:flex-1"
                          placeholder={t('description')}
                          value={line.description}
                          onChange={(e) => updateLine(index, 'description', e.target.value)}
                          required
                        />
                        <Input
                          className="w-full sm:w-24 min-w-0"
                          type="number"
                          step="any"
                          placeholder={t('amount')}
                          value={line.amount}
                          onChange={(e) => updateLine(index, 'amount', e.target.value)}
                          required
                        />
                        <Select
                          value={line.gig_type_id}
                          onValueChange={(value) => updateLine(index, 'gig_type_id', value)}
                        >
                          <SelectTrigger aria-label={`${t('type')} ${index + 1}`} title={gigTypes.find(type => type.id === line.gig_type_id)?.name} aria-invalid={!gigTypes.some((type) => type.id === line.gig_type_id)} className="w-full sm:w-40 min-w-0 truncate">
                            <SelectValue placeholder={t('type')}>{gigTypes.find(type => type.id === line.gig_type_id) && (
                              <span className="flex min-w-0 items-center gap-1"><span className="shrink-0">{gigTypes.find(type => type.id === line.gig_type_id)?.vat_rate}%</span><span className="truncate">{gigTypes.find(type => type.id === line.gig_type_id)?.name}</span></span>
                            )}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {gigTypes.map((type) => (
                              <SelectItem key={type.id} value={type.id}>
                                {type.name} ({type.vat_rate}%)
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {lines.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 shrink-0"
                            aria-label={tc('delete')}
                            title={tc('delete')}
                            onClick={() => removeLine(index)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Meddelande / Anteckningar */}
                <div className="space-y-2">
                  <Label>{t('invoiceMessage')}</Label>
                  <Textarea
                    placeholder={t('optionalMessagePlaceholder')}
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    rows={2}
                  />
                  <p className="text-xs text-muted-foreground">{t('prefilledFromNotes')}</p>
                </div>

                {/* Kopplade kvitton */}
                {(() => {
                  const allGigs = clientGigs.length ? clientGigs : initialSourcesActive ? initialGigs || (initialGig ? [initialGig] : []) : []
                  const allExpenses = allGigs.filter((g) => selectedGigIds.has(g.id)).flatMap((g) => g.expenses || [])
                  if (allExpenses.length === 0) return null
                  return (
                    <div className="space-y-3 pt-3 border-t">
                      <div className="flex items-center justify-between">
                        <Label className="flex items-center gap-2">
                          <Receipt className="h-4 w-4" />
                          {t('addReceiptsAsLines')}
                        </Label>
                        <span className="text-sm text-muted-foreground">
                          {currencyTotals(allExpenses.map(expense=>({amount:expense.amount,currency:expense.currency || null}))).map(({amount,currency}) => `${amount.toLocaleString(formatLocale)} ${currency || '—'}`).join(' · ')}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {allExpenses.map((expense) => {
                          const isAdded = lines.some((line) => line.expenseId === expense.id)
                          return (
                            <div
                              key={expense.id}
                              className={`flex items-center gap-2 p-2 rounded text-sm ${isAdded ? 'bg-primary/10 border border-primary/20' : 'bg-muted/50'}`}
                            >
                              <Checkbox
                                id={`expense-${expense.id}`}
                                checked={isAdded}
                                disabled={convertingReceipt}
                                onCheckedChange={async (checked) => {
                                  if (!checked) { setDirty(true); setLines(current=>current.filter(line=>line.expenseId!==expense.id)); return }
                                  setConvertingReceipt(true)
                                  try { const line = await expenseLine(expense); setDirty(true); setLines(current=>current.some(l=>l.expenseId===expense.id)?current:[...current,line]) }
                                  catch { toast.error(t('receiptConversionError')) }
                                  finally { setConvertingReceipt(false) }
                                }}
                              />
                              <label htmlFor={`expense-${expense.id}`} className="flex-1 cursor-pointer truncate">
                                {expense.supplier}
                                {expense.notes && <span className="text-muted-foreground"> - {expense.notes}</span>}
                              </label>
                              {expense.category && (
                                <Badge variant="outline" className="text-xs shrink-0">
                                  {categoryLabel(expense.category, te)}
                                </Badge>
                              )}
                              <span className="font-medium shrink-0">
                                {expense.amount.toLocaleString(formatLocale)} {expense.currency || '—'}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })()}
              </fieldset>
            </div>

            {pendingSave && <p role="status" className="px-6 py-2 text-sm">{t('retryUncertainSave')}</p>}
            {/* Footer */}
            {!canCreateInvoice && (
              <div className="px-6 pb-2">
                <UpgradePrompt
                  loading={planLoading}
                  loadError={loadError}
                  onRetry={refresh}
                  type="invoice"
                  current={usage?.invoice_count || 0}
                  limit={limits.invoices === Infinity ? 0 : limits.invoices}
                  showTrial={!hasHadSubscription}
                />
              </div>
            )}
            <DialogFooter className="px-6 py-4 border-t">
              <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={operationPending}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={loading || convertingReceipt || checkingAttempt || (!canCreateInvoice && !pendingSave)}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {pendingSave ? t('retrySave') : t('createInvoice')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>{confirmations}</>
  )
}
