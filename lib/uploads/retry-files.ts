/** Keep failed files for retry, without uploading successful files twice. */
export async function uploadPendingFiles<T>(files: readonly T[], upload: (file: T) => Promise<unknown>): Promise<T[]> {
  const failed: T[] = []
  for (const file of files) {
    try {
      await upload(file)
    } catch {
      failed.push(file)
    }
  }
  return failed
}
