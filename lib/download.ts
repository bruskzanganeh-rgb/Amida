export async function downloadFile(url: string, filename: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('Could not download file. Please try again.')
  const blob = await res.blob()
  if (!blob.size) throw new Error('The downloaded file is empty. Please try again.')
  const blobUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = blobUrl
  a.download = filename
  try {
    document.body.appendChild(a)
    a.click()
  } finally {
    URL.revokeObjectURL(blobUrl)
    a.remove()
  }
}
