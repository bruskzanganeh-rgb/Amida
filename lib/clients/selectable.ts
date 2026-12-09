/** Keep an archived client attached to an existing form, but omit other archived choices. */
export function selectableClients<T extends { id: string; archived_at?: string | null }>(
  clients: T[], retainedIds: (string | null | undefined)[] = [],
): T[] {
  const retained = new Set(retainedIds.filter(Boolean))
  return clients.filter(client => !client.archived_at || retained.has(client.id))
}
