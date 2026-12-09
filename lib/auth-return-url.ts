/** Keep authentication return destinations inside this application. */
export function authReturnUrl(origin: string, next: string | null, fallback: string): URL {
  const destination = new URL(fallback, origin)
  if (!next?.startsWith('/') || next.startsWith('//')) return destination
  try {
    const candidate = new URL(next, origin)
    return candidate.origin === origin ? candidate : destination
  } catch {
    return destination
  }
}
