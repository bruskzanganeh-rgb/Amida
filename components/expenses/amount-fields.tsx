'use client'

import type { ComponentProps } from 'react'
import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { splitTypedAmount } from '@/lib/expenses/signed-amount'
import { cn } from '@/lib/utils'

/** Expense or refund. The amount itself is always entered without a minus. */
export function ExpenseKindToggle({
  isRefund,
  onChange,
  className,
}: {
  isRefund: boolean
  onChange: (isRefund: boolean) => void
  className?: string
}) {
  const t = useTranslations('expense')
  return (
    <div
      role="group"
      aria-label={t('entryKind')}
      className={cn('grid grid-cols-2 rounded-md border bg-muted p-0.5', className)}
    >
      {[false, true].map((refund) => (
        <button
          key={String(refund)}
          type="button"
          aria-pressed={isRefund === refund}
          onClick={() => onChange(refund)}
          className={cn(
            'rounded px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            isRefund === refund ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {refund ? t('refund') : t('expense')}
        </button>
      ))}
    </div>
  )
}

/** A text field, because number fields hide unreadable input and report it as
 * empty. Typing a minus switches the entry to a refund. */
export function AmountInput({
  value,
  onValueChange,
  onRefund,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> & {
  value: string
  onValueChange: (text: string, negative: boolean) => void
  onRefund: () => void
}) {
  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder="0"
      value={value}
      onChange={(e) => {
        const typed = splitTypedAmount(e.target.value)
        if (typed.negative) onRefund()
        onValueChange(typed.text, typed.negative)
      }}
    />
  )
}
