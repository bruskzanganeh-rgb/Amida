'use client'

import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { readJsonSafe } from '@/lib/http'
import { convert, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Loader2,
  Upload,
  Image as ImageIcon,
  X,
  Sparkles,
  AlertCircle,
  PenLine,
  AlertTriangle,
  FileText,
} from 'lucide-react'
import NextImage from 'next/image'
import { toast } from 'sonner'
import { Capacitor } from '@capacitor/core'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'
import { GigCombobox } from '@/components/expenses/gig-combobox'
import { GigListBox } from '@/components/expenses/gig-listbox'
import { isValidReceiptFile, ALLOWED_RECEIPT_EXTENSIONS } from '@/lib/upload/file-validation'
import { EXPENSE_CATEGORIES, categoryLabel } from '@/lib/expenses/categories'
import { AmountInput, ExpenseKindToggle } from '@/components/expenses/amount-fields'
import { signedAmount } from '@/lib/expenses/signed-amount'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { ReceiptLiveCamera } from '@/components/expenses/receipt-live-camera'
import { ReceiptCropEditor } from '@/components/expenses/receipt-crop-editor'
import type { ReceiptBounds } from '@/lib/upload/crop-receipt'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'

type UploadReceiptDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  gigId?: string
  gigTitle?: string
  existingSuppliers?: string[]
}

type Gig = {
  id: string
  date: string
  project_name: string | null
  venue: string | null
  status: string
  client: { name: string } | null
}

type ParsedData = {
  date: string | null
  supplier: string
  currency: string
  category: string
  notes?: string
  confidence: number
}

type DuplicateInfo = {
  id: string
  date: string
  supplier: string
  amount: number
  category: string | null
  matchType?: 'exact' | 'contains' | 'fuzzy'
  inputSupplier?: string
}

const currencies = SUPPORTED_CURRENCIES

export function UploadReceiptDialog({
  open,
  onOpenChange,
  onSuccess,
  gigId,
  gigTitle,
  existingSuppliers = [],
}: UploadReceiptDialogProps) {
  const t = useTranslations('expense')
  const tc = useTranslations('common')
  const tt = useTranslations('toast')
  const { code: baseCurrency, symbol: baseCurrencySymbol } = useBaseCurrency()
  const formatLocale = useFormatLocale()
  const {
    canScanReceipt,
    limits,
    usage,
    hasHadSubscription,
    loading: planLoading,
    loadError,
    refresh,
  } = useSubscription()
  const saveRequestId = useRef<string | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const [cropOriginal, setCropOriginal] = useState<File | null>(null)
  const [cropBusy, setCropBusy] = useState(false)
  const [adjustCrop, setAdjustCrop] = useState(false)
  const [cropNeedsReview, setCropNeedsReview] = useState(false)
  const cropGeneration = useRef(0)
  const [step, setStep] = useState<'upload' | 'review' | 'saving'>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [scanning, setScanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const hasUnsavedReceipt = open && (file !== null || step !== 'upload')

  const [cameraAvailable, setCameraAvailable] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [liveCamera, setLiveCamera] = useState(false)
  useEffect(() => {
    setCameraAvailable(Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('DocumentScanner'))
  }, [])

  async function cropPhoto(photo: File) {
    const generation = ++cropGeneration.current
    setCropBusy(true)
    setAdjustCrop(false)
    setCropNeedsReview(false)
    setCropOriginal(null)
    setFile(photo)
    try {
      const { autoCropReceipt } = await import('@/lib/upload/crop-receipt')
      const cropped = await autoCropReceipt(photo)
      if (generation !== cropGeneration.current) return
      if (cropped && isValidReceiptFile(cropped).valid) {
        setCropOriginal(photo)
        setFile(cropped)
      } else {
        setCropNeedsReview(true)
      }
    } catch {
      if (generation === cropGeneration.current) setCropNeedsReview(true)
    } finally {
      if (generation === cropGeneration.current) setCropBusy(false)
    }
  }

  async function applyManualCrop(bounds: ReceiptBounds) {
    const original = cropOriginal ?? file
    if (!original) return
    const generation = ++cropGeneration.current
    setCropBusy(true)
    try {
      const { manualCropReceipt } = await import('@/lib/upload/crop-receipt')
      const cropped = await manualCropReceipt(original, bounds)
      if (generation !== cropGeneration.current) return
      if (!cropped || !isValidReceiptFile(cropped).valid) throw new Error()
      setCropOriginal(original)
      setFile(cropped)
      setAdjustCrop(false)
      setCropNeedsReview(false)
    } catch {
      if (generation === cropGeneration.current) toast.error(t('cameraScanError'))
    } finally {
      if (generation === cropGeneration.current) setCropBusy(false)
    }
  }

  function selectFile(selectedFile: File) {
    setCropOriginal(null)
    setAdjustCrop(false)
    setCropNeedsReview(false)
    setError(null)
    if (['image/jpeg', 'image/png', 'image/webp'].includes(selectedFile.type)) {
      void cropPhoto(selectedFile)
    } else setFile(selectedFile)
  }

  async function captureReceipt() {
    if (!cameraAvailable) {
      setLiveCamera(true)
      return
    }
    setCapturing(true)
    try {
      const { scanReceipt } = await import('@/lib/upload/scan-receipt')
      const receipt = await scanReceipt()
      if (!receipt) return
      if (!isValidReceiptFile(receipt).valid) throw new RangeError()
      setCropOriginal(null)
      setFile(receipt)
      setError(null)
    } catch (error) {
      toast.error(t(error instanceof RangeError ? 'scanTooLarge' : 'cameraScanError'))
    } finally {
      setCapturing(false)
    }
  }

  async function loadGigs() {
    const { data } = await supabase
      .from('gigs')
      .select('id, date, project_name, venue, status, client:clients(name)')
      .in('status', ['pending', 'accepted', 'completed', 'invoiced', 'paid'])
      .order('date', { ascending: false })

    setGigs((data || []) as unknown as Gig[])
  }

  useEffect(() => {
    if (!hasUnsavedReceipt) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsavedReceipt])
  const [error, setError] = useState<string | null>(null)
  const [gigs, setGigs] = useState<Gig[]>([])
  const [selectedGigId, setSelectedGigId] = useState<string>(gigId || 'none')
  const [duplicateWarning, setDuplicateWarning] = useState<DuplicateInfo | null>(null)
  const [isPrivate, setIsPrivate] = useState(false)
  // Raw string the user is typing in the amount field, so it can be cleared
  // (empty) and accept in-progress decimals like "0." without snapping to 0.
  const [amountStr, setAmountStr] = useState('')
  const [isRefund, setIsRefund] = useState(false)
  const supabase = createClient()

  const [formData, setFormData] = useState<ParsedData>({
    date: new Date().toISOString().split('T')[0],
    supplier: '',
    currency: 'SEK',
    category: 'other',
    notes: '',
    confidence: 0,
  })

  const [previewFile, setPreviewFile] = useState<{ file: File; url: string } | null>(null)
  useEffect(() => {
    if (!file) {
      setPreviewFile(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewFile({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])
  const fileUrl = previewFile?.file === file ? previewFile?.url : null
  const preview = file?.type.startsWith('image/') ? fileUrl : null
  const pdfUrl = file?.type === 'application/pdf' ? fileUrl : null

  // Ladda uppdrag om dialogen öppnas utan gigId
  useEffect(() => {
    if (open && !gigId) {
      loadGigs()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadGigs is stable; only re-run when dialog opens
  }, [open, gigId])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (selectedFile) {
      const validation = isValidReceiptFile(selectedFile)
      if (!validation.valid) {
        toast.error(validation.error)
        e.target.value = ''
        return
      }

      e.target.value = ''
      selectFile(selectedFile)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const droppedFile = e.dataTransfer.files[0]
    if (droppedFile) {
      const validation = isValidReceiptFile(droppedFile)
      if (!validation.valid) {
        toast.error(validation.error)
        return
      }

      selectFile(droppedFile)
    }
  }

  // Hoppa över AI och gå direkt till manuell inmatning
  const handleSkipAI = () => {
    setFormData({
      date: new Date().toISOString().split('T')[0],
      supplier: '',
      currency: baseCurrency,
      category: 'travel',
      notes: '',
      confidence: 0,
    })
    setAmountStr('')
    setIsRefund(false)
    setStep('review')
  }

  const handleScan = async () => {
    if (!file) return
    if (!canScanReceipt) return

    setScanning(true)
    setError(null)

    try {
      saveRequestId.current ??= crypto.randomUUID()
      const formDataToSend = new FormData()
      formDataToSend.append('request_id', saveRequestId.current)
      formDataToSend.append('file', file)

      const response = await fetch('/api/expenses/scan', {
        method: 'POST',
        body: formDataToSend,
      })

      const result = await readJsonSafe<{
        error?: string
        data: {
          date: string | null
          supplier: string
          amount: number
          currency: string | null
          category: string | null
          notes?: string
          confidence: number
        }
      }>(response)

      if (!response.ok || !result) {
        throw new Error(result?.error || t('couldNotScanReceipt'))
      }

      setFormData({
        date: result.data.date || new Date().toISOString().split('T')[0],
        supplier: result.data.supplier,
        currency: result.data.currency || 'SEK',
        category: result.data.category || 'other',
        notes: result.data.notes || '',
        confidence: result.data.confidence,
      })
      // The scan returns refunds as negative amounts.
      setAmountStr(result.data.amount ? String(Math.abs(result.data.amount)) : '')
      setIsRefund(result.data.amount < 0)

      // Track usage
      fetch('/api/usage/increment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'receipt_scan' }),
      }).catch(() => {})

      setStep('review')
    } catch {
      // Vid AI-fel, erbjud manuell inmatning istället
      setError(t('aiCouldNotReadReceipt'))
      handleSkipAI()
    } finally {
      setScanning(false)
    }
  }

  const handleSave = async (forceSave = false) => {
    if (!file) return
    if (!formData.supplier.trim()) {
      toast.error(t('supplierRequired'))
      return
    }

    setSaving(true)
    setError(null)
    if (!forceSave) setDuplicateWarning(null)

    try {
      const amount = signedAmount(amountStr, isRefund)
      if (!formData.date || amount === null) throw new Error(t('receiptDateAmountRequired'))
      // A foreign amount must never be labelled as the company's currency after a failed conversion.
      let amountBase = amount
      if (formData.currency !== baseCurrency) {
        try {
          const { converted, rate } = await convert(
            amount,
            formData.currency as SupportedCurrency,
            baseCurrency,
            formData.date,
          )
          if (!Number.isFinite(converted) || !Number.isFinite(rate) || rate <= 0) throw new Error('Invalid rate')
          amountBase = converted
        } catch {
          throw new Error(t('receiptConversionFailed', { from: formData.currency, to: baseCurrency }))
        }
      }

      saveRequestId.current ??= crypto.randomUUID()
      const formDataToSend = new FormData()
      formDataToSend.append('request_id', saveRequestId.current)
      formDataToSend.append('file', file)
      formDataToSend.append('date', formData.date || '')
      formDataToSend.append('supplier', formData.supplier)
      formDataToSend.append('amount', amount.toString())
      formDataToSend.append('currency', formData.currency)
      formDataToSend.append('amount_base', amountBase.toString())
      formDataToSend.append('category', formData.category)
      formDataToSend.append('notes', formData.notes || '')
      formDataToSend.append('is_private', isPrivate ? 'true' : 'false')
      if (selectedGigId && selectedGigId !== 'none') {
        formDataToSend.append('gig_id', selectedGigId)
      }
      if (forceSave) {
        formDataToSend.append('forceSave', 'true')
      }

      const response = await fetch('/api/expenses/create-with-receipt', {
        method: 'POST',
        body: formDataToSend,
      })

      const result = await readJsonSafe<{
        error?: string
        success?: boolean
        isDuplicate?: boolean
        existingExpense: Omit<DuplicateInfo, 'matchType' | 'inputSupplier'>
        matchType?: DuplicateInfo['matchType']
      }>(response)

      // Dublettkontroll - visa varning istället för att spara
      if (result?.isDuplicate && !forceSave) {
        setDuplicateWarning({
          ...result.existingExpense,
          matchType: result.matchType,
          inputSupplier: formData.supplier,
        })
        setSaving(false)
        return
      }

      if (!response.ok || result?.success !== true) {
        throw new Error(result?.error || tt('couldNotSaveExpense'))
      }

      // Reset och stäng
      resetDialog()
      onSuccess()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : tt('genericError'))
    } finally {
      setSaving(false)
    }
  }

  const resetDialog = () => {
    saveRequestId.current = null
    setConfirmClose(false)
    setStep('upload')
    cropGeneration.current++
    setCropBusy(false)
    setLiveCamera(false)
    setAdjustCrop(false)
    setCropNeedsReview(false)
    setCropOriginal(null)
    setFile(null)
    setError(null)
    setDuplicateWarning(null)
    setIsPrivate(false)
    setAmountStr('')
    setIsRefund(false)
    setSelectedGigId(gigId || 'none')
    setFormData({
      date: new Date().toISOString().split('T')[0],
      supplier: '',
      currency: 'SEK',
      category: 'other',
      notes: '',
      confidence: 0,
    })
  }

  const handleClose = (open: boolean) => {
    if (!open && (hasUnsavedReceipt || scanning || saving)) {
      setConfirmClose(true)
      return
    }
    if (!open) resetDialog()
    onOpenChange(open)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent
          onOpenAutoFocus={() => {
            openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            const opener = openerRef.current
            if (!opener?.isConnected) return
            event.preventDefault()
            // The discard confirmation also restores focus as it unmounts.
            requestAnimationFrame(() => {
              if (opener.isConnected) opener.focus()
            })
          }}
          className={`amida-receipt-dialog max-h-[90vh] ${step === 'review' ? 'flex flex-col w-[95vw] md:max-w-5xl' : 'sm:max-w-[600px] overflow-y-auto'}`}
        >
          <DialogHeader>
            <DialogTitle>
              {step === 'upload' ? t('uploadReceipt') : t('reviewAndSave')}
              {gigTitle && <span className="text-muted-foreground font-normal text-base ml-2">– {gigTitle}</span>}
            </DialogTitle>
            <DialogDescription>
              {step === 'upload' ? t('uploadReceiptDescription') : t('reviewDescription')}
            </DialogDescription>
          </DialogHeader>

          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-sm">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </div>
          )}

          {duplicateWarning && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                    {duplicateWarning.matchType === 'exact' ? t('duplicateFound') : t('possibleDuplicateFound')}
                  </p>
                  <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">
                    {t('similarExpenseExists')}: <strong>{duplicateWarning.supplier}</strong> -{' '}
                    {duplicateWarning.amount.toLocaleString(formatLocale)} {baseCurrencySymbol} ({duplicateWarning.date}
                    ){duplicateWarning.category && ` [${duplicateWarning.category}]`}
                  </p>
                  {duplicateWarning.matchType &&
                    duplicateWarning.matchType !== 'exact' &&
                    duplicateWarning.inputSupplier &&
                    duplicateWarning.inputSupplier.toLowerCase() !== duplicateWarning.supplier.toLowerCase() && (
                      <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                        {t('youEntered')}: &quot;{duplicateWarning.inputSupplier}&quot; → {t('matchedWith')}: &quot;
                        {duplicateWarning.supplier}&quot;
                      </p>
                    )}
                  <div className="flex gap-2 mt-3">
                    <Button size="sm" variant="outline" onClick={() => setDuplicateWarning(null)}>
                      {tc('cancel')}
                    </Button>
                    <Button size="sm" variant="default" onClick={() => handleSave(true)} disabled={saving}>
                      {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                      {t('saveAnyway')}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              {!file && !liveCamera && (
                <Button type="button" className="w-full" onClick={captureReceipt} disabled={capturing || cropBusy}>
                  {t('scanPaperReceipt')}
                </Button>
              )}
              {liveCamera && open ? (
                <ReceiptLiveCamera
                  onCancel={() => setLiveCamera(false)}
                  onSystemCamera={() => {
                    setLiveCamera(false)
                    cameraInputRef.current?.click()
                  }}
                  onCapture={(photo) => {
                    setLiveCamera(false)
                    setError(null)
                    void cropPhoto(photo)
                  }}
                />
              ) : adjustCrop && file ? (
                <ReceiptCropEditor
                  file={cropOriginal ?? file}
                  busy={cropBusy}
                  onApply={applyManualCrop}
                  onCancel={() => {
                    setAdjustCrop(false)
                    setCropNeedsReview(false)
                  }}
                />
              ) : (
                <div
                  className={`
                border-2 border-dashed rounded-lg p-8 text-center cursor-pointer
                transition-colors
                ${preview ? 'border-green-300 dark:border-green-900/40 bg-green-50 dark:bg-green-950/30' : 'border-gray-300 dark:border-border hover:border-gray-400 dark:hover:border-gray-600'}
              `}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={cropBusy ? (e) => e.preventDefault() : handleDrop}
                  onClick={() => !cropBusy && !file && fileInputRef.current?.click()}
                >
                  {file ? (
                    <div className="space-y-4">
                      {preview ? (
                        <div className="relative max-h-48 h-48 w-full mx-auto">
                          <NextImage
                            src={preview}
                            alt=""
                            fill
                            className="object-contain rounded-lg shadow-sm"
                            unoptimized
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col items-center">
                          <FileText className="h-16 w-16 text-red-500" />
                          <p className="text-sm text-gray-500 dark:text-muted-foreground mt-2">{t('pdfFile')}</p>
                        </div>
                      )}
                      <p className="text-sm text-green-600 font-medium break-all">{file?.name}</p>
                      {preview && file.type !== 'image/gif' && (
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={cropBusy}
                            onClick={(e) => {
                              e.stopPropagation()
                              setAdjustCrop(true)
                            }}
                          >
                            {cropBusy ? t('receiptCropping') : t('receiptAdjustCrop')}
                          </Button>
                          {cropOriginal && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation()
                                setFile(cropOriginal)
                                setCropOriginal(null)
                                setCropNeedsReview(false)
                              }}
                            >
                              {t('receiptUseOriginal')}
                            </Button>
                          )}
                        </div>
                      )}
                      {cropOriginal && <p className="text-xs text-muted-foreground">{t('receiptCroppedPreview')}</p>}
                      {cropNeedsReview && (
                        <p className="text-sm text-muted-foreground">{t('receiptCropNotDetected')}</p>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={cropBusy}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (fileInputRef.current) fileInputRef.current.value = ''
                          setCropOriginal(null)
                          setCropNeedsReview(false)
                          setFile(null)
                        }}
                      >
                        <X className="h-4 w-4 mr-1" />
                        {tc('remove')}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="mx-auto w-12 h-12 rounded-full bg-gray-100 dark:bg-muted flex items-center justify-center">
                        <ImageIcon className="h-6 w-6 text-gray-400 dark:text-muted-foreground" />
                      </div>
                      <button
                        type="button"
                        className="min-h-11 rounded-md px-2 text-sm text-gray-600 dark:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        onClick={(event) => {
                          event.stopPropagation()
                          fileInputRef.current?.click()
                        }}
                      >
                        {t('selectReceiptFile')}
                      </button>
                      <p className="text-xs text-gray-400 dark:text-muted-foreground">{t('fileFormats')}</p>
                    </div>
                  )}
                </div>
              )}

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const photo = e.target.files?.[0]
                  e.target.value = ''
                  if (!photo) return
                  const validation = isValidReceiptFile(photo)
                  if (!validation.valid) {
                    toast.error(validation.error)
                    return
                  }
                  setError(null)
                  void cropPhoto(photo)
                }}
              />
              <input
                id="receipt-file"
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_RECEIPT_EXTENSIONS}
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          )}

          {step === 'review' && (
            <div className="flex flex-col md:flex-row gap-6 min-w-0 flex-1 overflow-y-auto">
              {/* Vänster kolumn: Kvittobild */}
              <div className="w-full md:w-44 md:shrink-0 space-y-3">
                <Label className="text-sm font-medium">{t('receipt')}</Label>
                {file &&
                  (preview ? (
                    <div className="relative w-full h-40 md:h-56 rounded-lg border shadow-sm overflow-hidden">
                      <NextImage src={preview} alt="" fill className="object-contain" unoptimized />
                    </div>
                  ) : pdfUrl ? (
                    <iframe
                      src={pdfUrl}
                      className="w-full h-40 md:h-56 rounded-lg border shadow-sm"
                      title="PDF preview"
                    />
                  ) : (
                    <div className="w-full h-40 md:h-56 rounded-lg border flex flex-col items-center justify-center bg-gray-50 dark:bg-muted">
                      <FileText className="h-12 w-12 text-red-500" />
                      <p className="text-xs text-gray-500 dark:text-muted-foreground mt-2">{t('pdfFile')}</p>
                    </div>
                  ))}
                {file && <p className="text-xs text-gray-500 dark:text-muted-foreground truncate">{file.name}</p>}
                {formData.confidence > 0 && (
                  <p className="text-xs text-gray-400 dark:text-muted-foreground">
                    {t('aiConfidence')}: {Math.round(formData.confidence * 100)}%
                  </p>
                )}
              </div>

              {/* Mitten kolumn: Formulärfält */}
              <div className="w-full md:w-72 md:shrink-0 space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="date">{t('date')}</Label>
                  <Input
                    id="date"
                    type="date"
                    value={formData.date || ''}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="supplier">{t('supplier')}</Label>
                  <Input
                    id="supplier"
                    list="supplier-suggestions"
                    value={formData.supplier}
                    onChange={(e) => setFormData({ ...formData, supplier: e.target.value })}
                    placeholder={t('supplierPlaceholder')}
                  />
                  {existingSuppliers.length > 0 && (
                    <datalist id="supplier-suggestions">
                      {existingSuppliers.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  )}
                </div>

                <ExpenseKindToggle isRefund={isRefund} onChange={setIsRefund} />

                <div className="flex gap-3">
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="amount">{t('amount')}</Label>
                    <AmountInput
                      id="amount"
                      value={amountStr}
                      onValueChange={setAmountStr}
                      onRefund={() => setIsRefund(true)}
                    />
                  </div>
                  <div className="w-24 space-y-1">
                    <Label htmlFor="currency">{t('currency')}</Label>
                    <Select
                      value={formData.currency}
                      onValueChange={(value) => setFormData({ ...formData, currency: value })}
                    >
                      <SelectTrigger className="w-full">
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
                </div>

                <div className="space-y-1">
                  <Label htmlFor="category">{t('category')}</Label>
                  <Select
                    value={formData.category}
                    onValueChange={(value) => setFormData({ ...formData, category: value })}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EXPENSE_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {categoryLabel(c, t)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="notes">{t('notes')}</Label>
                  <Textarea
                    id="notes"
                    rows={2}
                    value={formData.notes || ''}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    placeholder={t('optionalDescription')}
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <Checkbox checked={isPrivate} onCheckedChange={(checked) => setIsPrivate(checked === true)} />
                  <span className="text-sm">{t('privateHint')}</span>
                </label>
              </div>

              {/* Höger kolumn: Uppdragsväljare */}
              {!gigId && (
                <div className="flex-1 min-w-0 space-y-2">
                  <Label>
                    {t('linkToGig')} <span className="text-muted-foreground font-normal">({tc('optional')})</span>
                  </Label>
                  <div className="md:hidden">
                    <GigCombobox gigs={gigs} value={selectedGigId} onValueChange={setSelectedGigId} />
                  </div>
                  <div className="hidden md:block">
                    <GigListBox gigs={gigs} value={selectedGigId} onValueChange={setSelectedGigId} />
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'upload' && !liveCamera && !adjustCrop && !cropBusy && !canScanReceipt && file && (
            <div className="px-6 pb-2">
              <UpgradePrompt
                loading={planLoading}
                loadError={loadError}
                onRetry={refresh}
                type="scan"
                current={usage?.receipt_scan_count || 0}
                limit={limits.receiptScans === Infinity ? 0 : limits.receiptScans}
                showTrial={!hasHadSubscription}
                onManualFallback={handleSkipAI}
              />
            </div>
          )}

          <DialogFooter>
            {step === 'upload' && !liveCamera && !adjustCrop && (
              <div className="flex gap-2 w-full justify-between">
                <Button variant="outline" onClick={() => handleClose(false)}>
                  {tc('cancel')}
                </Button>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={handleSkipAI}
                    disabled={!file || scanning || cropBusy || adjustCrop}
                  >
                    <PenLine className="mr-2 h-4 w-4" />
                    {t('manualEntry')}
                  </Button>
                  <Button
                    onClick={handleScan}
                    disabled={!file || scanning || cropBusy || adjustCrop || !canScanReceipt}
                  >
                    {scanning ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        {t('scanningReceipt')}
                      </>
                    ) : (
                      <>
                        <Sparkles className="mr-2 h-4 w-4" />
                        {t('scanWithAI')}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}

            {step === 'review' && (
              <>
                <Button variant="outline" disabled={saving} onClick={() => setStep('upload')}>
                  {tc('back')}
                </Button>
                <Button onClick={() => handleSave()} disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t('saving')}
                    </>
                  ) : (
                    <>
                      <Upload className="mr-2 h-4 w-4" />
                      {t('saveExpense')}
                    </>
                  )}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title={t('discardTitle')}
        description={scanning || saving ? t('waitBeforeClosing') : t('discardDescription')}
        confirmDisabled={scanning || saving}
        confirmLabel={t('discardChanges')}
        cancelLabel={t('keepEditing')}
        onConfirm={() => {
          resetDialog()
          onOpenChange(false)
        }}
      />
    </>
  )
}
