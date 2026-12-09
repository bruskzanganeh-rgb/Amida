'use client'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useTranslations } from 'next-intl'

type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmDisabled?: boolean
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'default' | 'destructive'
  onConfirm: () => void
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmDisabled = false,
  cancelLabel,
  variant = 'default',
  onConfirm,
}: ConfirmDialogProps) {
  const tc = useTranslations('common')
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto rounded-xl motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[16px] sm:text-lg">{title}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line text-[14px] leading-relaxed sm:text-sm">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-[44px] text-[14px] sm:min-h-8 sm:text-sm">{cancelLabel || tc('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            disabled={confirmDisabled}
            className={
              'min-h-[44px] text-[14px] sm:min-h-8 sm:text-sm ' + (variant === 'destructive' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : '')
            }
          >
            {confirmLabel || tc('confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
