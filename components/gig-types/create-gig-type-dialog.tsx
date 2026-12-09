'use client'

import { useState, useEffect, useRef } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { readJsonSafe } from '@/lib/http'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Loader2, Languages } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

type CreateGigTypeDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  onCreated?: (id: string) => void
}

export function CreateGigTypeDialog({ open, onOpenChange, onSuccess, onCreated }: CreateGigTypeDialogProps) {
  const [loading, setLoading] = useState(false)
  const [translating, setTranslating] = useState(false)
  const [formData, setFormData] = useState({
    name: '',
    name_en: '',
    vat_rate: '0',
    color: '#3b82f6',
  })

  const initialForm = { name: '', name_en: '', vat_rate: '0', color: '#3b82f6' }
  const dirty = JSON.stringify(formData) !== JSON.stringify(initialForm)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  function requestClose(next: boolean) {
    if (loading) return
    if (!next && dirty) { setConfirmDiscard(true); return }
    onOpenChange(next)
  }
  useEffect(() => {
    if (!open || !dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [open, dirty])

  const supabase = createClient()
  const t = useTranslations('gigTypes')
  const tc = useTranslations('common')
  const locale = useLocale()
  const translationRequest = useRef(0)
  useEffect(() => {
    translationRequest.current += 1
    setTranslating(false)
    return () => { translationRequest.current += 1 }
  }, [open])

  async function handleTranslate() {
    if (!formData.name.trim()) return
    const source = formData.name, previousEnglish = formData.name_en
    const request = ++translationRequest.current
    setTranslating(true)
    try {
      const res = await fetch('/api/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: source, targetLang: 'en' }),
      })
      const data = await readJsonSafe<{ translation?: string }>(res)
      if (!res.ok || typeof data?.translation !== 'string' || !data.translation.trim()) throw new Error('Translation unavailable')
      if (request !== translationRequest.current) return
      setFormData(prev => prev.name === source && prev.name_en === previousEnglish
        ? { ...prev, name_en: data.translation! } : prev)
    } catch {
      if (request === translationRequest.current) toast.error(t('translationError'))
    } finally {
      if (request === translationRequest.current) setTranslating(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)

    try {
    const { data: created, error } = await supabase
      .from('gig_types')
      .insert([
        {
          name: formData.name,
          name_en: locale === 'en' ? formData.name : formData.name_en || null,
          vat_rate: parseFloat(formData.vat_rate),
          color: formData.color,
          is_default: false,
        },
      ])
      .select('id')
      .single()

    setLoading(false)

    if (error || !created?.id) {
      console.error('Error creating gig type:', error)
      toast.error(t('createError'))
    } else {
      toast.success(t('createSuccess'))
      setFormData({
        name: '',
        name_en: '',
        vat_rate: '0',
        color: '#3b82f6',
      })
      onSuccess()
      if (created) onCreated?.(created.id)
      onOpenChange(false)
    }
    } catch {
      toast.error(t('createError'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
    <ConfirmDialog open={confirmDiscard} onOpenChange={setConfirmDiscard} title={t('discardTitle')} description={t('discardDescription')} confirmLabel={t('discardChanges')} cancelLabel={t('keepEditing')} onConfirm={() => { setFormData(initialForm); setConfirmDiscard(false); onOpenChange(false) }} />
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent className="sm:max-w-[425px] [&_input]:min-h-[44px] [&_button]:min-h-[44px] sm:[&_input]:min-h-8 sm:[&_button]:min-h-8">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('newGigType')}</DialogTitle>
            <DialogDescription>{t('newGigTypeDescription')}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="name">
                {t('name')} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="name"
                placeholder={t('namePlaceholder')}
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                required
              />
            </div>

            {locale !== 'en' && (
              <div className="grid gap-2">
                <Label htmlFor="name_en">{t('nameEn')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="name_en"
                    placeholder={t('nameEnPlaceholder')}
                    value={formData.name_en}
                    onChange={(e) => setFormData({ ...formData, name_en: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={t('translateToEnglish')}
                    onClick={handleTranslate}
                    disabled={translating || !formData.name.trim()}
                    className="shrink-0"
                  >
                    {translating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('nameEnHint')}</p>
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="vat_rate">
                {t('vatRate')} (%) <span className="text-destructive">*</span>
              </Label>
              <Input
                id="vat_rate"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={formData.vat_rate}
                onChange={(e) => setFormData({ ...formData, vat_rate: e.target.value })}
                required
              />
              <p className="text-xs text-muted-foreground">{t('vatRateHint')}</p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="color">{t('color')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="color"
                  type="color"
                  value={formData.color}
                  onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                  className="w-20 h-10"
                />
                <span className="text-sm text-muted-foreground">{formData.color}</span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={loading}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  )
}
