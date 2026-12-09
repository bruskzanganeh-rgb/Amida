/** Both gig upload paths store one filename directly inside the gig's folder. */
export function belongsToGigFolder(path: string, gigId: string): boolean {
  const parts = path.split('/')
  if (parts.length !== 2 || parts[0] !== gigId) return false
  const filename = parts[1]
  return Boolean(filename) && filename !== '.' && filename !== '..' && !/[\\%?#]/.test(filename)
}
