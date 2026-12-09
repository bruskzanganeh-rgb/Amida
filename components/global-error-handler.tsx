'use client'

import { useEffect } from 'react'
import { diagnosticSource, formatBrowserErrorContext } from '@/lib/client-error-diagnostics'

const reported = new Set<string>()

function report(message: string, stack?: string, source?: string, line?: number, column?: number) {
  if (!message) return
  const page = window.location.origin + window.location.pathname
  const safeSource = diagnosticSource(source, window.location.origin)
  const key = [message, page, safeSource, line, column].join('|')
  if (reported.has(key)) return
  if (reported.size >= 100) reported.clear()
  reported.add(key)
  const asset = document.querySelector<HTMLScriptElement>('script[src*="/_next/static/"]')?.src
  fetch('/api/client-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: message.slice(0, 1000),
      stack: formatBrowserErrorContext(stack, {
        source: safeSource,
        line,
        column,
        online: navigator.onLine,
        visibility: document.visibilityState,
        appAsset: diagnosticSource(asset, window.location.origin),
      }),
      url: page,
    }),
  }).catch(() => {})
}

export function GlobalErrorHandler() {
  useEffect(() => {
    function onError(event: Event) {
      if (event instanceof ErrorEvent) {
        report(event.message, event.error?.stack, event.filename, event.lineno, event.colno)
      } else if (event.target instanceof HTMLScriptElement && event.target.src) {
        report('Script resource failed to load', undefined, event.target.src)
      }
    }

    function onUnhandledRejection(event: PromiseRejectionEvent) {
      const reason = event.reason
      const message = reason instanceof Error ? reason.message : String(reason)
      const stack = reason instanceof Error ? reason.stack : undefined
      report(`Unhandled rejection: ${message}`, stack)
    }

    // Capture failed script loads as well as JavaScript exceptions. Missing
    // resources do not bubble to the ordinary window error listener.
    window.addEventListener('error', onError, true)
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    return () => {
      window.removeEventListener('error', onError, true)
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
    }
  }, [])

  return null
}
