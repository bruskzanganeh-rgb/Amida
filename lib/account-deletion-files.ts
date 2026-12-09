export type DeletionFileBucket = 'expenses' | 'gig-attachments' | 'company-documents'
export type DeletionFileReference = { bucket: DeletionFileBucket; value: string | null }
export type DeletionFile = { bucket: DeletionFileBucket; path: string }
const buckets = new Set(['expenses', 'gig-attachments', 'company-documents'])

/** Resolves references only. The caller must first authorize the source rows and
 * provide every retained reference (including other companies) before removal. */
export function deletionFile(reference: DeletionFileReference, projectUrl: string): DeletionFile | null {
  if (reference.value === null || reference.value === '') return null
  if (!buckets.has(reference.bucket)) throw new Error('Unsupported deletion bucket')
  let path = reference.value
  if (/^[a-z][a-z\d+.-]*:/i.test(path)) {
    if (/(?:^|\/)\.{1,2}(?:\/|$|[?#])/.test(path) || /%2e/i.test(path)) throw new Error('File path requires review')
    const url = new URL(path)
    if (url.origin !== new URL(projectUrl).origin || url.username || url.password) throw new Error('External file reference requires review')
    const prefixes = ['public', 'sign', 'authenticated'].map(mode => `/storage/v1/object/${mode}/${reference.bucket}/`)
    const prefix = prefixes.find(candidate => url.pathname.startsWith(candidate))
    if (!prefix) throw new Error('File bucket could not be verified')
    path = decodeURIComponent(url.pathname.slice(prefix.length))
  }
  // Fail closed on ambiguous references; never turn a URL or traversal into a key.
  if (!path || path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f?#]/.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('File path requires review')
  }
  return { bucket: reference.bucket, path }
}

export function buildDeletionFileManifest(
  candidateReferences: DeletionFileReference[], retainedReferences: DeletionFileReference[], projectUrl: string,
): DeletionFile[] {
  const key = (file: DeletionFile) => JSON.stringify([file.bucket, file.path])
  const retained = new Set(retainedReferences.map(ref => deletionFile(ref, projectUrl)).filter((file): file is DeletionFile => file !== null).map(key))
  const files = new Map<string, DeletionFile>()
  for (const reference of candidateReferences) {
    const file = deletionFile(reference, projectUrl)
    if (file && !retained.has(key(file))) files.set(key(file), file)
  }
  return [...files.values()].sort((a,b) => key(a).localeCompare(key(b)))
}
