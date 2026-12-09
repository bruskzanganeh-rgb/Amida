'use client'

import styles from './gig-dialog.module.css'
import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { Database, Json } from '@/lib/types/supabase'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { selectableClients } from '@/lib/clients/selectable'
import { useTranslations } from 'next-intl'
import { GigAttachments } from './gig-attachments'
import { uploadPendingFiles } from '@/lib/uploads/retry-files'
import { uploadGigAttachment } from '@/lib/supabase/storage'
import { GigReceipts } from './gig-receipts'
import { MultiDayDatePicker } from '@/components/ui/multi-day-date-picker'
import { format } from 'date-fns'
import { SUPPORTED_CURRENCIES, type SupportedCurrency, getRate } from '@/lib/currency/exchange'
import { cn } from '@/lib/utils'
import { readJsonSafe } from '@/lib/http'
import { useMediaQuery } from '@/lib/hooks/use-media-query'
import { CreateClientDialog } from '@/components/clients/create-client-dialog'
import { matchClient } from '@/lib/schedule/match-client'
import { CreateGigTypeDialog } from '@/components/gig-types/create-gig-type-dialog'

type Gig = {
  id: string
  date: string
  start_date: string | null
  end_date: string | null
  total_days: number
  venue: string | null
  fee: number | null
  travel_expense: number | null
  project_name: string | null
  status: string
  notes?: string | null
  invoice_notes?: string | null
  response_deadline?: string | null
  client_id: string | null
  gig_type_id: string
  position_id?: string | null
  currency?: string | null
  exchange_rate?: number | null
  client: { name: string } | null
  gig_type: { name: string } | null
}

type Client = { id: string; name: string; archived_at: string | null }
type GigType = { id: string; name: string; vat_rate: number }
type Position = { id: string; name: string }

type InitialValues = {
  client_id?: string
  gig_type_id?: string
  position_id?: string
  fee?: string
  currency?: string
  venue?: string
  project_name?: string
}

type GigDialogProps = {
  gig: Gig | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  onCreated?: (gigId: string) => void
  initialDate?: Date
  initialValues?: InitialValues
}

const defaultFormData = {
  client_id: '',
  gig_type_id: '',
  position_id: '',
  fee: '',
  travel_expense: '',
  currency: 'SEK' as string,
  venue: '',
  project_name: '',
  notes: '',
  invoice_notes: '',
  status: 'pending',
  response_deadline: '',
}

export function GigDialog({
  gig,
  open,
  onOpenChange,
  onSuccess,
  onCreated,
  initialDate,
  initialValues,
}: GigDialogProps) {
  const t = useTranslations('gig')
  const tc = useTranslations('common')
  const tStatus = useTranslations('status')
  const tToast = useTranslations('toast')
  const isEditing = gig !== null
  const isLg = useMediaQuery('(min-width: 1024px)')
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [clients, setClients] = useState<Client[]>([])
  const [gigTypes, setGigTypes] = useState<GigType[]>([])
  const [positions, setPositions] = useState<Position[]>([])
  const [selectedDates, setSelectedDates] = useState<Date[]>([])
  const [formData, setFormData] = useState({ ...defaultFormData })
  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>('SEK')
  const [scheduleTexts, setScheduleTexts] = useState<Record<string, string>>({})
  const [dateVenues, setDateVenues] = useState<Record<string, string>>({}) // per-date venue overrides (yyyy-MM-dd → venue)
  const [parsedSessions, setParsedSessions] = useState<
    Record<string, { start: string; end: string | null; label?: string }[]>
  >({})
  const [parsingSessions, setParsingSessions] = useState<Record<string, boolean>>({})
  const [scanningSchedule, setScanningSchedule] = useState(false)
  const latestScheduleTexts = useRef(scheduleTexts)
  latestScheduleTexts.current = scheduleTexts
  const [scheduleFiles, setScheduleFiles] = useState<File[]>([])
  const scheduleFileRef = useRef<HTMLInputElement>(null)
  const [persistedGigId, setPersistedGigId] = useState<string | null>(null)
  const [scheduleUploadFailed, setScheduleUploadFailed] = useState(false)
  const [draftGigId, setDraftGigId] = useState<string | null>(null)
  const draftRequestGeneration = useRef(0)
  const [manualExchangeRate, setManualExchangeRate] = useState<string>('')
  const [showCreateClient, setShowCreateClient] = useState(false)
  const [showCreateGigType, setShowCreateGigType] = useState(false)
  const [showCreatePosition, setShowCreatePosition] = useState(false)
  const [newPositionName, setNewPositionName] = useState('')
  const [creatingPosition, setCreatingPosition] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  const supabase = createClient()

  // The effective gig ID — either the existing gig or the draft
  const effectiveGigId = isEditing ? gig.id : persistedGigId || draftGigId

  // Delete only the draft returned by this creation request.
  const deleteDraft = useCallback(async (id: string) => {
    try {
      const response = await fetch(`/api/gigs/draft?id=${id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error('Draft cleanup failed')
    } catch (err) {
      console.error('Failed to delete draft:', err)
    }
  }, [])

  const createDraft = useCallback(async (generation: number) => {
    try {
      const res = await fetch('/api/gigs/draft', { method: 'POST' })
      if (!res.ok) throw new Error('Draft creation failed')
      const data = await readJsonSafe<{ id: string }>(res)
      if (!data?.id) throw new Error('Draft ID missing')
      if (draftRequestGeneration.current !== generation) {
        // Closing/reopening invalidates this request. Do not attach its draft
        // to the next form, but let the response arrive so it can be removed.
        await deleteDraft(data.id)
        return
      }
      setDraftGigId(data.id)
    } catch (err) {
      console.error('Failed to create draft:', err)
      if (draftRequestGeneration.current === generation) toast.error(tToast('draftCreateError'))
    }
  }, [deleteDraft, tToast])

  // Do not delete the draft in beforeunload: the user may cancel navigation.
  // The existing abandoned-draft cleanup handles actual closed tabs.
  useEffect(() => {
    if (!open || !dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [open, dirty])

  // Load clients, gig types and positions when dialog opens
  useEffect(() => {
    const generation = ++draftRequestGeneration.current
    if (open) {
      setDirty(false)
      setPersistedGigId(null)
      setScheduleUploadFailed(false)
      setConfirmDiscard(false)
      setStep(1)
      loadClients()
      loadGigTypes()
      loadPositions()
      loadBaseCurrency()

      // Always reset schedule file state when dialog opens (prevents re-upload on edit)
      setScheduleFiles([])

      setManualExchangeRate('')


      // Reset form for create mode
      if (!gig) {
        setFormData({
          ...defaultFormData,
          ...(initialValues
            ? {
                client_id: initialValues.client_id || '',
                gig_type_id: initialValues.gig_type_id || '',
                position_id: initialValues.position_id || '',
                fee: initialValues.fee || '',
                currency: initialValues.currency || 'SEK',
                venue: initialValues.venue || '',
                project_name: initialValues.project_name || '',
              }
            : {}),
        })
        setSelectedDates(initialDate ? [initialDate] : [])
        setScheduleTexts({})
        setDateVenues({})
        setParsedSessions({})
        setParsingSessions({})
        createDraft(generation)
      }
    } else {
      // Dialog closing — clean up draft if it still exists
      if (draftGigId) {
        deleteDraft(draftGigId)
        setDraftGigId(null)
      }
    }
    return () => { draftRequestGeneration.current = generation + 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when dialog opens/closes; loader fns and form values are intentionally excluded to avoid re-triggering
  }, [open])

  // Populate form when gig changes (edit mode)
  useEffect(() => {
    if (gig && open) {
      setFormData({
        client_id: gig.client_id || '',
        gig_type_id: gig.gig_type_id || '',
        position_id: gig.position_id || '',
        fee: gig.fee?.toString() || '',
        travel_expense: gig.travel_expense?.toString() || '',
        currency: gig.currency || 'SEK',
        venue: gig.venue || '',
        project_name: gig.project_name || '',
        notes: gig.notes || '',
        invoice_notes: gig.invoice_notes || '',
        status: gig.status || 'pending',
        response_deadline: gig.response_deadline || '',
      })

      // Pre-populate exchange rate if editing a foreign currency gig
      if (gig.exchange_rate && gig.exchange_rate !== 1) {
        setManualExchangeRate(gig.exchange_rate.toString())
      } else {
        setManualExchangeRate('')
      }

      // Load gig dates
      loadGigDates(gig.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadGigDates is stable; only re-run when gig or open changes
  }, [gig, open])

  async function loadClients() {
    const { data } = await supabase.from('clients').select('id, name, archived_at').order('name')
    setClients(data || [])
  }

  async function loadGigTypes() {
    const { data } = await supabase.from('gig_types').select('id, name, vat_rate').order('name')
    setGigTypes(data || [])
  }

  async function loadPositions() {
    const { data } = await supabase.from('positions').select('id, name').order('sort_order')
    setPositions(data || [])
  }

  async function loadBaseCurrency() {
    const { data: membership } = await supabase.from('company_members').select('company_id').limit(1).single()
    if (membership) {
      const { data } = await supabase.from('companies').select('base_currency').eq('id', membership.company_id).single()
      if (data?.base_currency) {
        setBaseCurrency(data.base_currency as SupportedCurrency)
        if (!gig) {
          setFormData((f) => ({ ...f, currency: data.base_currency! }))
        }
      }
    }
  }

  async function handleCreatePosition() {
    if (!newPositionName.trim()) return
    setCreatingPosition(true)
    const { data: created, error } = await supabase
      .from('positions')
      .insert([{ name: newPositionName.trim() }])
      .select('id')
      .single()
    setCreatingPosition(false)
    if (error) {
      toast.error(tToast('createError'))
    } else if (created) {
      await loadPositions()
      setFormData((f) => ({ ...f, position_id: created.id }))
      setNewPositionName('')
      setShowCreatePosition(false)
    }
  }

  async function loadGigDates(gigId: string) {
    const { data } = await supabase
      .from('gig_dates')
      .select('date, schedule_text, sessions, venue')
      .eq('gig_id', gigId)
      .order('date')

    if (data && data.length > 0) {
      const dates = data.map((d) => new Date(d.date + 'T12:00:00'))
      setSelectedDates(dates)

      // Load schedule texts, existing parsed sessions, and per-date venues
      const texts: Record<string, string> = {}
      const sessions: Record<string, { start: string; end: string | null; label?: string }[]> = {}
      const venues: Record<string, string> = {}
      data.forEach((d) => {
        if (d.schedule_text) texts[d.date] = d.schedule_text
        if (d.sessions && Array.isArray(d.sessions) && d.sessions.length > 0) {
          sessions[d.date] = d.sessions as { start: string; end: string | null; label?: string }[]
        }
        if (d.venue) venues[d.date] = d.venue
      })
      setScheduleTexts(texts)
      setParsedSessions(sessions)
      setDateVenues(venues)
    } else {
      // Fallback to start_date if no gig_dates
      if (gig?.start_date) {
        setSelectedDates([new Date(gig.start_date + 'T12:00:00')])
      }
      setScheduleTexts({})
      setDateVenues({})
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (selectedDates.length === 0) {
      setStep(1)
      toast.warning(t('selectDate'))
      return
    }

    const needsClient = ['completed', 'invoiced', 'paid'].includes(formData.status)
    if (needsClient && (!formData.client_id || formData.client_id === 'none')) {
      toast.warning(t('clientRequired'))
      return
    }

    setLoading(true)

    // Sort dates
    const sortedDates = [...selectedDates].sort((a, b) => a.getTime() - b.getTime())

    // Use first date for the main date field
    const primaryDate = sortedDates[0]
    const dateTime = `${format(primaryDate, 'yyyy-MM-dd')}T00:00:00`

    // Calculate start and end dates
    const startDate = format(sortedDates[0], 'yyyy-MM-dd')
    const endDate = format(sortedDates[sortedDates.length - 1], 'yyyy-MM-dd')

    const fee = formData.fee ? parseFloat(formData.fee) : 0
    const travelExpense = formData.travel_expense ? parseFloat(formData.travel_expense) : null
    const currency = (formData.currency || baseCurrency) as SupportedCurrency

    // Identify unparsed schedule texts early for parallel fetch
    const unparsedEntries = Object.entries(scheduleTexts)
      .filter(([date, text]) => text.trim() && !parsedSessions[date])
      .map(([date, text]) => ({ date, text }))

    // Parallelize exchange rate + schedule parsing (independent network calls)
    const [exchangeResult, finalSessions] = await Promise.all([
      // Exchange rate
      (async () => {
        if (currency !== baseCurrency && (fee || travelExpense)) {
          // Use manual exchange rate if provided
          const manualRate = manualExchangeRate ? parseFloat(manualExchangeRate) : null
          if (manualRate && manualRate > 0) {
            return {
              exchangeRate: manualRate,
              feeBase: fee ? Math.round(fee * manualRate * 100) / 100 : fee,
              travelExpenseBase: travelExpense ? Math.round(travelExpense * manualRate * 100) / 100 : travelExpense,
            }
          }
          try {
            const rate = await getRate(currency, baseCurrency, startDate)
            setManualExchangeRate(rate.toString())
            return {
              exchangeRate: rate,
              feeBase: fee ? Math.round(fee * rate * 100) / 100 : fee,
              travelExpenseBase: travelExpense ? Math.round(travelExpense * rate * 100) / 100 : travelExpense,
            }
          } catch {
            toast.error(tToast('exchangeRateError'))
            setLoading(false)
            return null
          }
        }
        return { exchangeRate: 1.0, feeBase: fee, travelExpenseBase: travelExpense }
      })(),
      // Schedule parsing
      (async () => {
        if (unparsedEntries.length > 0) {
          try {
            const res = await fetch('/api/gigs/parse-schedule', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ entries: unparsedEntries }),
            })
            if (res.ok) {
              const data = await readJsonSafe<{
                sessions?: Record<string, { start: string; end: string | null; label?: string }[]>
              }>(res)
              return { ...parsedSessions, ...(data?.sessions || {}) }
            }
          } catch (err) {
            console.error('Schedule parse error:', err)
            toast.warning(tToast('scheduleParseError'))
          }
        }
        return { ...parsedSessions }
      })(),
    ])

    // If exchange rate fetch failed (null result), abort save
    if (!exchangeResult) return

    const { exchangeRate, feeBase, travelExpenseBase } = exchangeResult

    const gigData = {
      client_id: formData.client_id && formData.client_id !== 'none' ? formData.client_id : null,
      gig_type_id: formData.gig_type_id,
      position_id: formData.position_id && formData.position_id !== 'none' ? formData.position_id : null,
      date: dateTime,
      start_date: startDate,
      end_date: endDate,
      total_days: sortedDates.length,
      fee,
      travel_expense: travelExpense,
      currency,
      fee_base: feeBase,
      travel_expense_base: travelExpenseBase,
      exchange_rate: exchangeRate,
      venue: formData.venue || null,
      project_name: formData.project_name || null,
      notes: formData.notes || null,
      invoice_notes: formData.invoice_notes || null,
      status: formData.status as Database['public']['Enums']['gig_status'],
      response_deadline: formData.response_deadline || null,
    }

    // Build gig_dates with schedule data
    function buildGigDates(gigId: string) {
      return sortedDates.map((date) => {
        const key = format(date, 'yyyy-MM-dd')
        return {
          gig_id: gigId,
          date: key,
          schedule_text: scheduleTexts[key] || null,
          sessions: (finalSessions[key] || []) as Json,
          venue: dateVenues[key] || null, // per-date venue override
        }
      })
    }

    const targetId = isEditing ? gig.id : persistedGigId || draftGigId
    const { data: savedId, error: saveError } = await supabase.rpc('save_gig_with_dates', {
      p_id: targetId,
      p_gig: gigData,
      p_dates: buildGigDates(targetId || ''),
    })
    if (saveError || !savedId) {
      setLoading(false)
      toast.error(tToast(isEditing ? 'gigUpdateError' : 'gigCreateError', {
        error: saveError?.message || 'No saved gig returned',
      }))
      return
    }
    // The parent and dates are committed together before attachments are uploaded.
    setPersistedGigId(savedId)
    setDraftGigId(null)
    const failedFiles = await uploadScheduleFiles(savedId)
    if (failedFiles.length) {
      toast.dismiss('gig-schedule-import')
      setScheduleUploadFailed(true)
      setDirty(true)
      setLoading(false)
      onSuccess()
      return
    }
    setScheduleUploadFailed(false)
    if (!isEditing) {
      toast.success(tToast('gigCreated'))
      onCreated?.(savedId)
    }

    setLoading(false)
    onSuccess()
    onOpenChange(false)
  }

  function handleScheduleTextsChange(next: Record<string, string>) {
    // Parsed sessions only describe the text from which they were produced.
    setParsedSessions((previous) => Object.fromEntries(
      Object.entries(previous).filter(([date]) => scheduleTexts[date] === next[date]),
    ))
    setScheduleTexts(next)
  }

  async function handleParseScheduleText(date: string, text: string) {
    if (!text.trim()) {
      setParsedSessions((prev) => {
        const next = { ...prev }
        delete next[date]
        return next
      })
      return
    }
    setParsingSessions((prev) => ({ ...prev, [date]: true }))
    try {
      const res = await fetch('/api/gigs/parse-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: [{ date, text }] }),
      })
      if (res.ok) {
        const data = await readJsonSafe<{
          sessions?: Record<string, { start: string; end: string | null; label?: string }[]>
        }>(res)
        const sessions = data?.sessions?.[date]
        if (sessions && latestScheduleTexts.current[date] === text) {
          setParsedSessions((prev) => ({ ...prev, [date]: sessions }))
        }
      }
    } catch (err) {
      console.error('Schedule parse error:', err)
    } finally {
      setParsingSessions((prev) => ({ ...prev, [date]: false }))
    }
  }

  async function handleScanSchedule() {
    scheduleFileRef.current?.click()
  }

  // Upload all imported schedule files as 'schedule' attachments on the gig.
  async function uploadScheduleFiles(gigId: string) {
    const failed = await uploadPendingFiles(scheduleFiles, (file) => uploadGigAttachment(gigId, file, 'schedule'))
    setScheduleFiles(failed)
    return failed
  }

  type ParsedSession = { start: string; end: string | null; label?: string }

  async function handleScheduleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : []
    if (files.length === 0) return

    setScanningSchedule(true)

    // Merge parsed results across all selected images/PDFs.
    const mergedSessions: Record<string, ParsedSession[]> = {}
    const mergedTexts: Record<string, string> = {}
    const mergedVenues: Record<string, string> = {}
    const dateSet = new Set<string>()
    let mergedProjectName = ''
    let mergedVenue = ''
    let mergedOrganizer = ''
    let okCount = 0

    try {
      for (const file of files) {
        const formDataUpload = new FormData()
        formDataUpload.append('file', file)

        const res = await fetch('/api/gigs/scan-schedule', { method: 'POST', body: formDataUpload })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          toast.error(body.error || tToast('scheduleScanFailed'))
          continue
        }

        const result = await readJsonSafe<{
          dates?: Record<string, ParsedSession[]>
          scheduleTexts?: Record<string, string>
          venues?: Record<string, string>
          projectName?: string
          venue?: string
          organizer?: string | null
        }>(res)
        okCount++

        if (result?.dates) {
          for (const [date, sessions] of Object.entries(result.dates)) {
            dateSet.add(date)
            if (Array.isArray(sessions) && sessions.length > 0) {
              mergedSessions[date] = [...(mergedSessions[date] || []), ...(sessions as ParsedSession[])]
            }
          }
        }
        if (result?.scheduleTexts) {
          for (const [date, txt] of Object.entries(result.scheduleTexts)) {
            mergedTexts[date] = mergedTexts[date] ? `${mergedTexts[date]}\n${txt}` : txt
          }
        }
        if (result?.venues && typeof result.venues === 'object') {
          for (const [date, v] of Object.entries(result.venues)) {
            if (!mergedVenues[date] && v) mergedVenues[date] = v as string
          }
        }
        if (result?.projectName && !mergedProjectName) mergedProjectName = result.projectName
        if (result?.venue && !mergedVenue) mergedVenue = result.venue
        if (result?.organizer && !mergedOrganizer) mergedOrganizer = result.organizer
      }

      if (dateSet.size > 0) {
        const dates = [...dateSet].sort().map((d) => new Date(d + 'T12:00:00'))
        setSelectedDates(dates)
      }
      if (Object.keys(mergedSessions).length > 0) {
        setParsedSessions((prev) => ({ ...prev, ...mergedSessions }))
      }
      if (Object.keys(mergedTexts).length > 0) {
        setScheduleTexts((prev) => ({ ...prev, ...mergedTexts }))
      }
      if (Object.keys(mergedVenues).length > 0) {
        setDateVenues((prev) => ({ ...prev, ...mergedVenues }))
      }
      if (mergedProjectName && !formData.project_name) {
        setFormData((f) => ({ ...f, project_name: mergedProjectName }))
      }
      if (mergedVenue && !formData.venue) {
        setFormData((f) => ({ ...f, venue: mergedVenue }))
      }
      const matchedClientId = matchClient(mergedOrganizer, clients)
      if (matchedClientId) {
        setFormData((f) => (f.client_id && f.client_id !== 'none' ? f : { ...f, client_id: matchedClientId }))
      }

      if (okCount > 0) {
        setScheduleFiles((prev) => [...prev, ...files])
        toast.success(tToast('scheduleScanned'), { id: 'gig-schedule-import' })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : tToast('unknownError')
      console.error('Schedule scan error:', message)
      toast.error(message)
    } finally {
      setScanningSchedule(false)
      if (scheduleFileRef.current) {
        scheduleFileRef.current.value = ''
      }
    }
  }

  function handleCancel() {
    if (loading || scanningSchedule) return
    if (dirty) {
      setConfirmDiscard(true)
      return
    }
    onOpenChange(false)
  }

  const statusOptions = [
    { value: 'tentative', label: tStatus('tentative') },
    { value: 'pending', label: tStatus('pending') },
    { value: 'accepted', label: tStatus('accepted') },
    { value: 'declined', label: tStatus('declined') },
    { value: 'completed', label: tStatus('completed') },
    { value: 'invoiced', label: tStatus('invoiced') },
    { value: 'paid', label: tStatus('paid') },
    { value: 'cancelled', label: tStatus('cancelled') },
  ]

  const sectionHeader = 'text-[11px] font-semibold uppercase tracking-widest text-muted-foreground/70'
  const sectionCard = 'rounded-lg border border-border/60 bg-card p-4 space-y-3'
  const fieldLabel = 'text-xs font-medium text-muted-foreground'

  return (
    <>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('discardTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t(persistedGigId ? 'discardAfterSaveDescription' : 'discardDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('keepEditing')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setDirty(false); onOpenChange(false) }}>
              {t('discardChanges')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={open} onOpenChange={(next) => next ? onOpenChange(true) : handleCancel()}>
        <DialogContent
          className={cn(styles.dialog, "flex flex-col max-h-[90vh] p-0 gap-0 w-[calc(100vw-2rem)] md:max-w-7xl")}
          style={{ maxWidth: 1280 }}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <form ref={formRef}
            onChange={() => setDirty(true)}
            onClickCapture={(event) => {
              if ((event.target as HTMLElement).closest('[role="option"], [role="checkbox"], button[aria-pressed]')) setDirty(true)
            }}
            onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-border/50 shrink-0">
              <DialogHeader>
                <div>
                  <DialogTitle className="text-base font-semibold tracking-tight">
                    {isEditing ? t('editGig') : t('newGig')}
                  </DialogTitle>
                  <DialogDescription className="text-sm text-muted-foreground mt-0.5">
                    {isEditing ? t('editGigDescription') : t('createGigDescription')}
                  </DialogDescription>
                </div>
              </DialogHeader>
            </div>

            {/* Main 2-column layout */}
            <div className="grid grid-cols-1 lg:grid-cols-2 min-h-0 flex-1 overflow-hidden">
              {/* Dates and import — first step */}
              <div
                className={cn(
                  'lg:border-r border-border/40 bg-muted/30 p-4 flex flex-col overflow-y-auto',
                  !isLg && step !== 1 && 'hidden',
                )}
              >
                  <MultiDayDatePicker
                    selectedDates={selectedDates}
                    onDatesChange={setSelectedDates}
                    disabled={loading || scanningSchedule}
                    scheduleTexts={scheduleTexts}
                    onScheduleTextsChange={handleScheduleTextsChange}
                    onScanSchedule={handleScanSchedule}
                    parsedSessions={parsedSessions}
                    parsingSessions={parsingSessions}
                    onParseScheduleText={handleParseScheduleText}
                    commonVenue={formData.venue}
                    onCommonVenueChange={(venue) => setFormData((previous) => ({ ...previous, venue }))}
                    dateVenues={dateVenues}
                    onDateVenuesChange={setDateVenues}
                  />
                <input
                  ref={scheduleFileRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.gif"
                  multiple
                  className="hidden"
                  onChange={handleScheduleFileSelected}
                />
              </div>
              {/* Details — second step on mobile */}
              <div className={cn('overflow-y-auto px-5 py-4 space-y-3', !isLg && step !== 2 && 'hidden')}>
                {/* Section: Gig Details */}
                <div className={sectionCard}>
                  <p className={sectionHeader}>{t('sectionGig')}</p>
                  <div className={cn("grid gap-3", positions.length > 0 && "md:grid-cols-2")}>
                    <div className="space-y-1">
                      <Label className={fieldLabel}>
                        {t('type')} <span className="text-destructive">*</span>
                      </Label>
                      <Select
                        value={formData.gig_type_id}
                        onValueChange={(value) => {
                          if (value === '__create__') {
                            setShowCreateGigType(true)
                            return
                          }
                          setFormData({ ...formData, gig_type_id: value })
                        }}
                      >
                        <SelectTrigger className="h-9 w-full truncate" data-testid="gig-type-select">
                          <SelectValue placeholder={t('selectType')} />
                        </SelectTrigger>
                        <SelectContent>
                          {gigTypes.map((type) => (
                            <SelectItem key={type.id} value={type.id}>
                              {type.name} ({type.vat_rate}%)
                            </SelectItem>
                          ))}
                          <SelectSeparator />
                          <SelectItem value="__create__" className="text-primary font-medium">
                            {t('addNewGigType')}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {positions.length > 0 ? (
                      <div className="space-y-1">
                        <Label className={fieldLabel}>{t('position')}</Label>
                        <Select
                          value={formData.position_id}
                          onValueChange={(value) => {
                            if (value === '__create__') {
                              setShowCreatePosition(true)
                              return
                            }
                            setFormData({ ...formData, position_id: value })
                          }}
                        >
                          <SelectTrigger className="h-9 w-full truncate" aria-label={t('position')}>
                            <SelectValue placeholder={t('selectPosition')} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">{t('none')}</SelectItem>
                            {positions.map((pos) => (
                              <SelectItem key={pos.id} value={pos.id}>
                                {pos.name}
                              </SelectItem>
                            ))}
                            <SelectSeparator />
                            <SelectItem value="__create__" className="text-primary font-medium">
                              {t('addNewPosition')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ) : (
                      <div />
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <div className="space-y-1">
                      <Label className={fieldLabel}>{t('projectName')}</Label>
                      <Input
                        className="h-9"
                        placeholder={t('projectNamePlaceholder')}
                        value={formData.project_name}
                        onChange={(e) => setFormData({ ...formData, project_name: e.target.value })}
                      />
                    </div>

                  </div>
                </div>

                {/* Section: Client & Fees */}
                <div className={sectionCard}>
                  <p className={sectionHeader}>{t('sectionClientFee')}</p>
                  <div className="space-y-1">
                    <Label className={fieldLabel}>
                      {t('client')}{' '}
                      {['completed', 'invoiced', 'paid'].includes(formData.status) && (
                        <span className="text-destructive">*</span>
                      )}
                    </Label>
                    <Select
                      value={formData.client_id || 'none'}
                      onValueChange={(value) => {
                        if (value === '__create__') {
                          setShowCreateClient(true)
                          return
                        }
                        setFormData({ ...formData, client_id: value })
                      }}
                    >
                      <SelectTrigger className="h-9 w-full truncate" aria-label={t('client')}>
                        <SelectValue placeholder={t('selectClient')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t('noClient')}</SelectItem>
                        {selectableClients(clients, [formData.client_id, gig?.client_id]).map((client) => (
                          <SelectItem key={client.id} value={client.id}>
                            {client.name}
                          </SelectItem>
                        ))}
                        <SelectSeparator />
                        <SelectItem value="__create__" className="text-primary font-medium">
                          {t('addNewClient')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-[1fr_120px] gap-3">
                    <div className="space-y-1">
                      <Label className={fieldLabel}>{t('fee')}</Label>
                      <Input
                        className="h-9"
                        type="number"
                        min="0"
                        step="any"
                        placeholder="0"
                        value={formData.fee}
                        onChange={(e) => setFormData({ ...formData, fee: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className={fieldLabel}>{t('currency')}</Label>
                      <Select
                        value={formData.currency}
                        onValueChange={(value) => {
                          // Reset any auto-fetched/typed rate so it can't leak from a
                          // previous currency; the correct rate is fetched on save.
                          setManualExchangeRate('')
                          setFormData({ ...formData, currency: value })
                        }}
                      >
                        <SelectTrigger className="h-9 w-full">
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
                  </div>
                  {formData.currency && formData.currency !== baseCurrency && (
                    <div className="space-y-1">
                      <Label className={fieldLabel}>
                        {t('exchangeRateLabel', { from: formData.currency, to: baseCurrency })}
                      </Label>
                      <Input
                        className="h-9"
                        type="number"
                        min="0"
                        step="any"
                        placeholder={t('exchangeRateAuto')}
                        value={manualExchangeRate}
                        onChange={(e) => setManualExchangeRate(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label className={fieldLabel}>{t('status')}</Label>
                    <Select
                      value={formData.status}
                      onValueChange={(value) => setFormData({ ...formData, status: value })}
                    >
                      <SelectTrigger className="h-9 w-full" data-testid="gig-status-select">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {statusOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {(formData.status === 'pending' || formData.status === 'tentative') && (
                    <div className="space-y-1">
                      <Label className={fieldLabel}>{t('responseDeadline')}</Label>
                      <Input
                        className="h-9"
                        type="date"
                        value={formData.response_deadline}
                        onChange={(e) => setFormData({ ...formData, response_deadline: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                {/* Section: Notes */}
                <div className={sectionCard}>
                  <p className={sectionHeader}>{t('sectionNotes')}</p>
                  <div className="space-y-1">
                    <Label className={fieldLabel}>{t('notes')}</Label>
                    <Textarea
                      placeholder={t('notesPlaceholder')}
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      rows={2}
                      className="resize-none text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className={fieldLabel}>{t('invoiceNotes')}</Label>
                    <Textarea
                      placeholder={t('invoiceNotesPlaceholder')}
                      value={formData.invoice_notes}
                      onChange={(e) => setFormData({ ...formData, invoice_notes: e.target.value })}
                      rows={2}
                      className="resize-none text-sm"
                    />
                    <p className="text-[11px] text-muted-foreground/60">{t('invoiceNotesHint')}</p>
                  </div>
                </div>

                {/* Section: Receipts & Attachments */}
                {effectiveGigId ? (
                  <div className={sectionCard}>
                    <p className={sectionHeader}>{t('sectionAttachments')}</p>
                    <div className="space-y-3">
                      <GigReceipts
                        gigId={effectiveGigId}
                        gigTitle={formData.project_name || gig?.gig_type?.name}
                        disabled={loading}
                      />
                      <GigAttachments gigId={effectiveGigId} disabled={loading} />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 px-4 py-3 rounded-lg border border-dashed border-border/40 text-muted-foreground/50">
                    <Paperclip className="h-4 w-4 shrink-0" />
                    <p className="text-xs">{t('attachmentsLoading')}</p>
                  </div>
                )}
              </div>

            </div>

            {scheduleUploadFailed && (
              <div role="alert" className="mx-5 my-2 shrink-0 max-h-32 overflow-y-auto rounded-lg border border-amber-300/60 bg-amber-50/60 p-3 text-sm text-foreground">
                <p className="font-medium">{t('filesPendingTitle')}</p>
                <p className="text-muted-foreground">{t('filesPendingDescription')}</p>
                <ul className="mt-1 list-disc pl-4 break-all">
                  {scheduleFiles.map((file, index) => <li key={`${file.name}-${index}`}>{file.name}</li>)}
                </ul>
              </div>
            )}
            {/* Footer */}
            <div className="px-6 py-3 border-t border-border/50 flex items-center gap-2.5 shrink-0 bg-card">
              {!isLg && step === 2 && (
                <Button type="button" variant="outline" size="sm" onClick={() => setStep(1)}>
                  {tc('back')}
                </Button>
              )}
              <div className="flex-1" />
              <Button type="button" variant="outline" size="sm" onClick={handleCancel} disabled={loading}>
                {tc('cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={loading}
                onClick={() => {
                  if (!isLg && step === 1) {
                    setStep(2)
                  } else {
                    formRef.current?.requestSubmit()
                  }
                }}
              >
                {loading && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                {!isLg && step === 1 ? tc('next') : scheduleUploadFailed ? t('saveRetryFiles') : isEditing ? t('saveChanges') : t('createGig')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Inline create dialogs */}
      <CreateClientDialog
        open={showCreateClient}
        onOpenChange={setShowCreateClient}
        onSuccess={loadClients}
        onCreated={(id) => setFormData((f) => ({ ...f, client_id: id }))}
      />
      <CreateGigTypeDialog
        open={showCreateGigType}
        onOpenChange={setShowCreateGigType}
        onSuccess={loadGigTypes}
        onCreated={(id) => setFormData((f) => ({ ...f, gig_type_id: id }))}
      />

      {/* Inline position create dialog */}
      <Dialog open={showCreatePosition} onOpenChange={setShowCreatePosition}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t('newPosition')}</DialogTitle>
            <DialogDescription>{t('newPositionDescription')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-4">
            <div className="space-y-1">
              <Label className="text-sm font-medium">{t('positionName')}</Label>
              <Input
                placeholder={t('positionNamePlaceholder')}
                value={newPositionName}
                onChange={(e) => setNewPositionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleCreatePosition()
                  }
                }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowCreatePosition(false)}>
              {tc('cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={creatingPosition || !newPositionName.trim()}
              onClick={handleCreatePosition}
            >
              {creatingPosition && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {tc('create')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
