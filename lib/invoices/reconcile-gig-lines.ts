type Line = {
  description: string
  amount: string
  gig_type_id: string
  sourceGigId?: string
  expenseId?: string
}

/** Reconcile only generated gig rows; user-entered and selected receipt rows survive. */
export function reconcileGigLines(current: Line[], selectedIds: Set<string>, added: Line[]): Line[] {
  const kept = current.filter((line) => !line.sourceGigId || selectedIds.has(line.sourceGigId))
  const meaningful = kept.filter((line) =>
    line.description || line.amount || line.gig_type_id || line.expenseId || line.sourceGigId,
  )
  const result = [...meaningful, ...added]
  return result.length ? result : [{ description: '', amount: '', gig_type_id: '' }]
}
