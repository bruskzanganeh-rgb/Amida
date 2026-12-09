import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it } from 'vitest'
import { MultiDayDatePicker } from '@/components/ui/multi-day-date-picker'
import sv from '@/messages/sv.json'
import en from '@/messages/en.json'

function Calendar() {
  const [dates, setDates] = useState([new Date(2026, 11, 18)])
  return createElement(MultiDayDatePicker, { selectedDates: dates, onDatesChange: setDates })
}

it.each([['sv', sv], ['en', en]] as const)('names the month controls and preserves both selected days in %s', async (locale, messages) => {
  const view = document.createElement('div')
  const root = createRoot(view)
  const button = (label: string) => {
    const control = view.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
    expect(control).toBeTruthy()
    return control!
  }
  try {
    await act(async () => root.render(createElement(NextIntlClientProvider, {
      locale, messages, timeZone: 'Europe/Stockholm', children: createElement(Calendar),
    })))
    expect(button('2026-12-18').getAttribute('aria-pressed')).toBe('true')
    await act(async () => button(messages.datePicker.nextMonth).click())
    expect(view.querySelector('[aria-live="polite"]')?.textContent).toContain('2027')
    await act(async () => button('2027-01-03').click())
    expect(button('2027-01-03').getAttribute('aria-pressed')).toBe('true')
    const range = new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: 'short', day: 'numeric',
    }).formatRange(new Date(2026, 11, 18), new Date(2027, 0, 3))
    expect(view.textContent).toContain(range)
    await act(async () => button(messages.datePicker.previousMonth).click())
    expect(button('2026-12-18').getAttribute('aria-pressed')).toBe('true')
    await act(async () => button(messages.datePicker.nextMonth).click())
    expect(button('2027-01-03').getAttribute('aria-pressed')).toBe('true')
  } finally {
    await act(async () => root.unmount())
  }
})
