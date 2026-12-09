/** Keep the uploaded file's format when a suggested or edited name changes. */
export function documentFilename(name: string | undefined, original: string): string {
  const candidate = name?.trim() || original
  const extension = original.match(/\.(pdf|png|jpe?g|webp|gif)$/i)?.[0]
  if (!extension || candidate.toLowerCase().endsWith(extension.toLowerCase())) return candidate
  // Replace a conflicting known format; dots in ordinary names remain intact.
  return candidate.replace(/\.(pdf|png|jpe?g|webp|gif)$/i, '') + extension
}
