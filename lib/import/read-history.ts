type HistoryQuery<T> = PromiseLike<{ data: T[] | null; error: unknown }> & {
  order(column: string, options: { ascending: boolean }): HistoryQuery<T>
  limit(count: number): HistoryQuery<T>
  gt(column: string, value: string): HistoryQuery<T>
}

/** Read beyond the API row cap; any missing page aborts the import preflight. */
export async function readImportHistory<T extends { id: string }>(makeQuery: () => HistoryQuery<T>) {
  const rows: T[] = []
  let cursor: string | undefined
  for (;;) {
    let query = makeQuery().order('id', { ascending: true }).limit(500)
    if (cursor) query = query.gt('id', cursor)
    const { data, error } = await query
    if (error || !Array.isArray(data)) return { data: null, error: error || new Error('Missing history page') }
    if (data.length === 0) return { data: rows, error: null }
    const last = data[data.length - 1].id
    if (!last || (cursor && last <= cursor)) return { data: null, error: new Error('Invalid history cursor') }
    rows.push(...data)
    cursor = last
    // Continue even after a short page: the server may enforce a lower row cap.
  }
}
