import type { SupabaseClient } from '@supabase/supabase-js'
import { deletionFile, type DeletionFile } from './account-deletion-files'

/** Execute only a persisted, authorized manifest. The caller must prevent new
 * references/uploads and recheck the deletion lease before every batch. Storage
 * removal is idempotent: a retry may include objects already removed. */
export async function removeAccountDeletionFiles(
  storage: Pick<SupabaseClient['storage'], 'from'>,
  files: readonly DeletionFile[],
  assertDeletionStillAuthorized: () => Promise<void>,
): Promise<void> {
  // Validate the entire manifest before the first destructive operation.
  const grouped = new Map<string, Set<string>>()
  for (const file of files) {
    const validated = deletionFile({ bucket: file.bucket, value: file.path }, 'https://manifest.invalid')
    if (!validated || validated.path !== file.path) throw new Error('Invalid deletion manifest')
    if (!grouped.has(file.bucket)) grouped.set(file.bucket, new Set())
    grouped.get(file.bucket)!.add(file.path)
  }
  for (const [bucket, paths] of grouped) {
    const keys = [...paths]
    for (let offset = 0; offset < keys.length; offset += 100) {
      await assertDeletionStillAuthorized()
      const { error } = await storage.from(bucket).remove(keys.slice(offset, offset + 100))
      // Do not swallow failures, including apparent 404s: those can also mean a
      // missing bucket or bad configuration, not merely an already-deleted file.
      if (error) throw new Error('Account file removal could not be confirmed', { cause: error })
    }
  }
  await assertDeletionStillAuthorized()
}
