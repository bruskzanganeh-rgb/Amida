import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, expect, it, vi } from 'vitest'
import messages from '@/messages/en.json'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'

afterEach(cleanup)

it.each(['invoice', 'scan'] as const)('shows a real limit only after loading %s usage', type => {
  const onRetry = vi.fn()
  function prompt(loading: boolean, loadError: boolean, limit: number) {
    return createElement(NextIntlClientProvider, {locale:'en', messages, timeZone:'UTC',
      children:createElement(UpgradePrompt, {type, current:limit, limit, loading, loadError, onRetry}),
    })
  }
  const view = render(prompt(true, false, 0))
  expect(screen.getByRole('status').textContent).toContain('Loading your plan')
  expect(screen.queryByRole('link')).toBeNull()
  view.rerender(prompt(false, true, 0))
  fireEvent.click(screen.getByRole('button', {name:'Try again'}))
  expect(onRetry).toHaveBeenCalledOnce()
  expect(screen.queryByRole('link')).toBeNull()
  view.rerender(prompt(false, false, 3))
  expect(screen.getByRole('link').getAttribute('href')).toBe('/settings?tab=subscription')
  expect(view.container.textContent).toContain('3/3')
})
