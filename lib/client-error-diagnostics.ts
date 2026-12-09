/** Remove credentials, query strings and fragments from a diagnostic source. */
export function diagnosticSource(value: string | undefined, pageOrigin: string): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value, pageOrigin)
    if (!['https:', 'http:'].includes(url.protocol)) return undefined
    if (url.origin !== pageOrigin) return url.origin
    return url.origin + url.pathname
  } catch {
    return undefined
  }
}

export type BrowserErrorContext = {
  source?: string
  line?: number
  column?: number
  online: boolean
  visibility: string
  appAsset?: string
}

export function formatBrowserErrorContext(stack: string | undefined, context: BrowserErrorContext) {
  const lines = [
    'Browser report:',
    'source=' + (context.source ?? 'unavailable'),
    ...(context.line ? ['line=' + context.line] : []),
    ...(context.column ? ['column=' + context.column] : []),
    'online=' + context.online,
    'visibility=' + context.visibility,
    ...(context.appAsset ? ['appAsset=' + context.appAsset] : []),
  ]
  return [stack?.slice(0, 4000), lines.join('\n')].filter(Boolean).join('\n\n').slice(0, 5000)
}
