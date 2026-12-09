export type ImportAcknowledgement = { fileId: string; success: boolean; skippedAsDuplicate?: boolean }

export function inspectImportResults<T extends ImportAcknowledgement>(results: T[] | undefined, expectedIds: string[]) {
  const expected = new Set(expectedIds)
  const counts = new Map<string, number>()
  const entries = Array.isArray(results) ? results : []
  for (const entry of entries) {
    if (entry && typeof entry.fileId === 'string') counts.set(entry.fileId, (counts.get(entry.fileId) || 0) + 1)
  }
  const acknowledged = entries.filter(entry =>
    entry && expected.has(entry.fileId) && counts.get(entry.fileId) === 1 &&
    typeof entry.success === 'boolean' &&
    (entry.skippedAsDuplicate === undefined || typeof entry.skippedAsDuplicate === 'boolean') &&
    !(entry.success && entry.skippedAsDuplicate),
  )
  return { acknowledged, complete: acknowledged.length === expected.size && entries.length === expected.size }
}

export function completedImportIds(results: ImportAcknowledgement[]): Set<string> {
  return new Set(results.filter(result => result.success || result.skippedAsDuplicate).map(result => result.fileId))
}

export function mergeImportResults<T extends ImportAcknowledgement>(previous: T[], next: T[]): T[] {
  const results = new Map(previous.map(result => [result.fileId, result]))
  for (const result of next) results.set(result.fileId, result)
  return [...results.values()]
}
