import { expect, it, vi } from 'vitest'
import { removeAccountDeletionFiles } from '@/lib/account-deletion-storage'
import type { DeletionFile } from '@/lib/account-deletion-files'

function fixture() {
  const remove = vi.fn().mockResolvedValue({ data: [], error: null })
  const from = vi.fn().mockReturnValue({ remove })
  const guard = vi.fn().mockResolvedValue(undefined)
  return { remove, from, guard, storage: { from } as unknown as Parameters<typeof removeAccountDeletionFiles>[0] }
}
const file: DeletionFile = { bucket: 'expenses', path: 'receipts/test.pdf' }
it('deduplicates and retries already absent objects without treating an empty success as failure', async () => {
  const f = fixture()
  await removeAccountDeletionFiles(f.storage, [file, file], f.guard)
  await removeAccountDeletionFiles(f.storage, [file], f.guard)
  expect(f.remove.mock.calls).toEqual([[[file.path]], [[file.path]]])
  expect(f.guard).toHaveBeenCalledTimes(4)
})
it('validates all paths before deleting any file', async () => {
  const f = fixture()
  await expect(removeAccountDeletionFiles(f.storage, [file, { ...file, path: '../other' }], f.guard)).rejects.toThrow()
  expect(f.remove).not.toHaveBeenCalled()
})
it('stops immediately on a storage failure, including 404', async () => {
  const f = fixture()
  f.remove.mockResolvedValueOnce({ error: { statusCode: '404' } })
  await expect(removeAccountDeletionFiles(f.storage, [file, { bucket: 'company-documents', path: 'user/doc.pdf' }], f.guard)).rejects.toThrow('could not be confirmed')
  expect(f.from).toHaveBeenCalledTimes(1)
})
it('rechecks authority before every batch and stops when the lease is lost', async () => {
  const f = fixture()
  f.guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Lease lost'))
  const files = Array.from({ length: 101 }, (_, i) => ({ ...file, path: `receipts/${i}.pdf` }))
  await expect(removeAccountDeletionFiles(f.storage, files, f.guard)).rejects.toThrow('Lease lost')
  expect(f.remove).toHaveBeenCalledTimes(1)
  expect(f.remove.mock.calls[0][0]).toHaveLength(100)
})
it('does not report completion if final authorization fails', async () => {
  const f = fixture()
  f.guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Lease lost'))
  await expect(removeAccountDeletionFiles(f.storage, [file], f.guard)).rejects.toThrow('Lease lost')
})
