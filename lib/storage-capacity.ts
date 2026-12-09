/** Advisory preflight only. Concurrent uploads still require server reservation. */
export async function checkUploadCapacity(incomingBytes: number): Promise<void> {
  if (!Number.isSafeInteger(incomingBytes) || incomingBytes < 0) throw new Error('Invalid file size')
  let allowed: unknown
  try {
    const response = await fetch(`/api/storage/quota?incomingBytes=${incomingBytes}`, {cache: 'no-store'})
    if (!response.ok) throw new Error('Quota unavailable')
    allowed = (await response.json())?.allowed
  } catch {
    throw new Error('Could not check storage capacity. Please try again.')
  }
  if (typeof allowed !== 'boolean') throw new Error('Could not check storage capacity. Please try again.')
  if (!allowed) throw new Error('STORAGE_QUOTA_EXCEEDED')
}
