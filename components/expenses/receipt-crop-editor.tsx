'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { ReceiptBounds } from '@/lib/upload/crop-receipt'

type Edges = { left: number; top: number; right: number; bottom: number }
type Props = { file: File; busy: boolean; onApply: (bounds: ReceiptBounds) => void; onCancel: () => void }

export function ReceiptCropEditor({ file, busy, onApply, onCancel }: Props) {
  const t = useTranslations('expense')
  const [url, setUrl] = useState('')
  const [edges, setEdges] = useState<Edges>({ left: 3, top: 3, right: 97, bottom: 97 })
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  function update(edge: keyof Edges, value: number) {
    setEdges((current) => ({
      ...current,
      [edge]:
        edge === 'left'
          ? Math.min(value, current.right - 5)
          : edge === 'right'
            ? Math.max(value, current.left + 5)
            : edge === 'top'
              ? Math.min(value, current.bottom - 5)
              : Math.max(value, current.top + 5),
    }))
  }
  return (
    <div className="rounded-lg border bg-background p-3 space-y-3">
      <p className="text-sm font-medium">{t('receiptAdjustCrop')}</p>
      <p className="text-xs text-muted-foreground">{t('receiptCropInstructions')}</p>
      {url && (
        <div className="flex justify-center">
          <div className="relative overflow-hidden inline-block select-none max-w-full">
            {/* Blob preview has intrinsic aspect ratio so crop coordinates match the actual image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={t('receipt')}
              className="block max-h-[38vh] max-w-full object-contain"
              draggable={false}
            />
            <div
              className="absolute border-2 border-white pointer-events-none"
              style={{
                left: edges.left + '%',
                top: edges.top + '%',
                right: 100 - edges.right + '%',
                bottom: 100 - edges.bottom + '%',
                boxShadow: '0 0 0 999px rgba(0,0,0,.48)',
              }}
            />
            {(['left', 'right'] as const).flatMap((horizontal) =>
              (['top', 'bottom'] as const).map((vertical) => (
                <button
                  key={horizontal + vertical}
                  type="button"
                  aria-label={t(`receiptCropEdge_${horizontal}`) + ' · ' + t(`receiptCropEdge_${vertical}`)}
                  className="absolute touch-none size-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow-md"
                  style={{ left: edges[horizontal] + '%', top: edges[vertical] + '%' }}
                  disabled={busy}
                  onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                    const rect = event.currentTarget.parentElement!.getBoundingClientRect()
                    update(horizontal, Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)))
                    update(vertical, Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100)))
                  }}
                  onKeyDown={(event) => {
                    const delta = event.shiftKey ? 5 : 1
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault()
                      update(
                        horizontal,
                        Math.max(0, Math.min(100, edges[horizontal] + (event.key === 'ArrowLeft' ? -delta : delta))),
                      )
                    }
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      update(
                        vertical,
                        Math.max(0, Math.min(100, edges[vertical] + (event.key === 'ArrowUp' ? -delta : delta))),
                      )
                    }
                  }}
                />
              )),
            )}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {(['left', 'right', 'top', 'bottom'] as const).map((edge) => (
          <label key={edge} className="text-xs text-muted-foreground">
            {t(`receiptCropEdge_${edge}`)}
            <input
              type="range"
              min={0}
              max={100}
              value={edges[edge]}
              onChange={(e) => update(edge, Number(e.target.value))}
              className="block w-full h-8 accent-primary"
              disabled={busy}
            />
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy} className="flex-1">
          {t('receiptKeepImage')}
        </Button>
        <Button
          type="button"
          onClick={() =>
            onApply({
              x: edges.left / 100,
              y: edges.top / 100,
              width: (edges.right - edges.left) / 100,
              height: (edges.bottom - edges.top) / 100,
            })
          }
          disabled={busy}
          className="flex-1"
        >
          {t('receiptApplyCrop')}
        </Button>
      </div>
    </div>
  )
}
