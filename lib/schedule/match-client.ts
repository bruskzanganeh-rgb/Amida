/**
 * Matches an organizer name read from a schedule (e.g. "NORTHLIGHT SYMPHONY ORCHESTRA")
 * against the company's clients. Returns the client id, or null when nothing matches well.
 */
function normalize(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|ab|hb|ltd|inc|gmbh|as|asa|oy)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function matchClient(
  organizer: string | null | undefined,
  clients: { id: string; name: string }[],
): string | null {
  if (!organizer) return null
  const target = normalize(organizer)
  if (target.length < 3) return null

  let best: { id: string; score: number } | null = null
  for (const client of clients) {
    const name = normalize(client.name)
    if (name.length < 3) continue
    let score = 0
    if (name === target) score = 1
    else if (target.includes(name) || name.includes(target)) {
      // Containment, weighted by how much of the longer name is covered
      score = Math.min(name.length, target.length) / Math.max(name.length, target.length)
      if (score < 0.4) continue
    }
    if (score > 0 && (!best || score > best.score)) best = { id: client.id, score }
  }
  return best?.id ?? null
}
