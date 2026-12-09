'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Camera, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { detectReceiptBounds, type ReceiptBounds } from '@/lib/upload/crop-receipt'

type Props = {
  onCapture: (image: File) => void
  onCancel: () => void
  onSystemCamera: () => void
}

function closeStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

export function ReceiptLiveCamera({ onCapture, onCancel, onSystemCamera }: Props) {
  const t = useTranslations('expense')
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const mounted = useRef(false)
  const busy = useRef(false)
  const [status, setStatus] = useState<'starting' | 'ready' | 'unavailable'>('starting')
  const [bounds, setBounds] = useState<ReceiptBounds | null>(null)
  const [aspect, setAspect] = useState(4 / 3)
  const [taking, setTaking] = useState(false)
  const [captureError, setCaptureError] = useState(false)

  useEffect(() => {
    mounted.current = true
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | undefined
    const video = videoRef.current
    const stop = () => {
      clearInterval(timer)
      clearTimeout(startupTimeout)
      closeStream(streamRef.current)
      streamRef.current = null
      if (video) video.srcObject = null
    }
    async function start() {
      try {
        if (!video || !navigator.mediaDevices?.getUserMedia) throw new Error()
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        })
        if (cancelled) {
          closeStream(stream)
          return
        }
        streamRef.current = stream
        video.srcObject = stream
        await video.play()
        if (cancelled) return
        clearTimeout(startupTimeout)
        setStatus('ready')
        setAspect((video.videoWidth || 4) / (video.videoHeight || 3))
        const sample = document.createElement('canvas')
        const ctx = sample.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        timer = setInterval(() => {
          if (busy.current || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
          const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
          sample.width = Math.max(1, Math.round(video.videoWidth * scale))
          sample.height = Math.max(1, Math.round(video.videoHeight * scale))
          try {
            ctx.drawImage(video, 0, 0, sample.width, sample.height)
            const detected = detectReceiptBounds(
              ctx.getImageData(0, 0, sample.width, sample.height).data,
              sample.width,
              sample.height,
            )
            setAspect(video.videoWidth / video.videoHeight)
            setBounds(
              detected
                ? {
                    x: detected.x / sample.width,
                    y: detected.y / sample.height,
                    width: detected.width / sample.width,
                    height: detected.height / sample.height,
                  }
                : null,
            )
          } catch {
            setBounds(null)
          }
        }, 300)
      } catch {
        if (!cancelled) {
          stop()
          setStatus('unavailable')
        }
      }
    }
    const visibility = () => {
      if (document.visibilityState !== 'hidden') return
      cancelled = true
      stop()
      setStatus('unavailable')
    }
    const startupTimeout = setTimeout(() => {
      cancelled = true
      stop()
      setStatus('unavailable')
    }, 15000)
    void start()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      mounted.current = false
      cancelled = true
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [])

  async function takePhoto() {
    const video = videoRef.current
    if (busy.current || !video || !video.videoWidth || !video.videoHeight) return
    busy.current = true
    setTaking(true)
    setCaptureError(false)
    try {
      // Keep the full still so the user can always restore or adjust it.
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 4096 / Math.max(video.videoWidth, video.videoHeight))
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error()
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94))
      if (!blob) throw new Error()
      if (!mounted.current) return
      closeStream(streamRef.current)
      streamRef.current = null
      onCapture(new File([blob], 'receipt-' + Date.now() + '.jpg', { type: 'image/jpeg' }))
    } catch {
      if (mounted.current) {
        setCaptureError(true)
        setTaking(false)
        busy.current = false
      }
    }
  }

  return (
    <section className="space-y-3 rounded-lg border bg-background p-3" aria-label={t('receiptLiveCamera')}>
      <div className="flex items-center justify-center overflow-hidden rounded-lg bg-black">
        <div
          className="relative w-full max-h-[50dvh]"
          style={{ aspectRatio: aspect, maxWidth: `calc(50dvh * ${aspect})` }}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="block h-full w-full object-contain"
            aria-label={t('receiptCameraPreview')}
          />
          {status === 'ready' && (
            <div
              className="pointer-events-none absolute rounded-md border-2 border-dashed border-white/70"
              style={{ left: '8%', right: '8%', top: '6%', bottom: '6%' }}
            />
          )}
          {status === 'ready' && bounds && (
            <div
              data-testid="receipt-detected-edges"
              className="pointer-events-none absolute rounded-sm border-2 border-emerald-400 bg-emerald-400/10"
              style={{
                left: bounds.x * 100 + '%',
                top: bounds.y * 100 + '%',
                width: bounds.width * 100 + '%',
                height: bounds.height * 100 + '%',
              }}
            />
          )}
          {status === 'starting' && (
            <div className="absolute inset-0 flex items-center justify-center text-white">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          )}
        </div>
      </div>
      <p className="text-center text-sm text-muted-foreground" role="status">
        {status === 'starting'
          ? t('receiptCameraStarting')
          : status === 'unavailable'
            ? t('receiptCameraUnavailable')
            : bounds
              ? t('receiptPaperFound')
              : t('receiptAimCamera')}
      </p>
      {captureError && <p className="text-sm text-destructive">{t('cameraScanError')}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onCancel} className="flex-1">
          {t('receiptCloseCamera')}
        </Button>
        {status !== 'ready' ? (
          <Button type="button" onClick={onSystemCamera} className="flex-1">
            {t('receiptSystemCamera')}
          </Button>
        ) : (
          <Button type="button" onClick={takePhoto} disabled={status !== 'ready' || taking} className="flex-1">
            <Camera className="h-4 w-4 mr-2" />
            {t('receiptTakePhoto')}
          </Button>
        )}
      </div>
    </section>
  )
}
