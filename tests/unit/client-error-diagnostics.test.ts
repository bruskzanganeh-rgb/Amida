import { describe, expect, it } from 'vitest'
import { diagnosticSource, formatBrowserErrorContext } from '@/lib/client-error-diagnostics'

describe('browser error diagnostics', () => {
  it('keeps a same-origin script path without URL secrets', () => {
    expect(diagnosticSource('/_next/static/chunks/example.js?secret=test#fragment', 'https://amida.example')).toBe(
      'https://amida.example/_next/static/chunks/example.js',
    )
  })
  it('records only the origin of an external script and rejects unsupported schemes', () => {
    expect(diagnosticSource('https://example.net/private/value?secret=test', 'https://amida.example')).toBe(
      'https://example.net',
    )
    expect(diagnosticSource('data:text/javascript,something', 'https://amida.example')).toBeUndefined()
  })
  it('retains a useful context for opaque Safari errors without pretending there is a stack', () => {
    const result = formatBrowserErrorContext(undefined, { online: true, visibility: 'visible' })
    expect(result).toContain('source=unavailable')
    expect(result).toContain('online=true')
  })
  it('preserves the stack and adds source line details', () => {
    const result = formatBrowserErrorContext('Error: test', {
      source: 'https://amida.example/a.js',
      line: 3,
      column: 5,
      online: false,
      visibility: 'hidden',
    })
    expect(result).toContain('Error: test')
    expect(result).toContain('line=3')
    expect(result).toContain('column=5')
  })
})
