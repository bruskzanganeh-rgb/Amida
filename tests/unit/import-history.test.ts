import { describe, expect, it } from 'vitest'
import { readImportHistory } from '@/lib/import/read-history'

describe('complete import history', () => {
  function source(count: number, failAfter?: string) {
    const records = Array.from({ length: count }, (_, n) => ({ id: String(n).padStart(6, '0') }))
    return () => {
      let cursor = ''
      const query = {
        order: () => query,
        limit: () => query,
        gt: (_: string, value: string) => {
          cursor = value
          return query
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(
            resolve({
              data: failAfter && cursor >= failAfter ? null : records.filter((r) => r.id > cursor).slice(0, 100),
              error: failAfter && cursor >= failAfter ? new Error('Unavailable') : null,
            }),
          ),
      }
      return query as never
    }
  }
  it('finds history beyond 1000 rows even when the server returns short pages', async () => {
    const result = await readImportHistory(source(1201))
    expect(result.error).toBeNull()
    expect(result.data).toHaveLength(1201)
    expect(result.data?.at(-1)?.id).toBe('001200')
  })
  it('does not present partial history as complete after a later read failure', async () => {
    const result = await readImportHistory(source(1201, '000199'))
    expect(result.data).toBeNull()
    expect(result.error).toBeTruthy()
  })
  it('handles an empty account', async () => {
    expect(await readImportHistory(source(0))).toEqual({ data: [], error: null })
  })
})
