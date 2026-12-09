import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { buildDeletionFileManifest, type DeletionFile } from '../lib/account-deletion-files'
import { removeAccountDeletionFiles } from '../lib/account-deletion-storage'

async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json', 'utf8'))
  assert.equal(config.API_URL, 'http://127.0.0.1:58321', 'Local test storage only')
  const client = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const prefix = `release-deletion-test/${randomUUID()}`
  const files: DeletionFile[] = ['expenses', 'gig-attachments', 'company-documents'].map(bucket => ({ bucket: bucket as DeletionFile['bucket'], path: `${prefix}/remove.txt` }))
  const keep: DeletionFile = { bucket: 'expenses', path: `${prefix}/keep.txt` }
  const all = [...files, keep]
  async function exists(file: DeletionFile) {
    const result = await client.storage.from(file.bucket).list(prefix)
    if (result.error) throw result.error
    return result.data.some(item => item.name === file.path.split('/').at(-1))
  }
  try {
    for (const file of all) {
      const { error } = await client.storage.from(file.bucket).upload(file.path, Buffer.from('Disposable local test'), { contentType: 'text/plain' })
      if (error) throw error
    }
    const manifest = buildDeletionFileManifest(all.map(f => ({ bucket: f.bucket, value: f.path })), [{ bucket: keep.bucket, value: keep.path }], config.API_URL)
    assert.equal(manifest.length, 3)
    let calls = 0
    await assert.rejects(removeAccountDeletionFiles(client.storage, manifest, async () => {
      if (++calls === 2) throw new Error('Simulated lease loss')
    }), /Simulated lease loss/)
    assert.equal(await exists(manifest[0]), false)
    for (const file of manifest.slice(1)) assert.equal(await exists(file), true)
    assert.equal(await exists(keep), true)
    await removeAccountDeletionFiles(client.storage, manifest, async () => {})
    await removeAccountDeletionFiles(client.storage, manifest, async () => {})
    for (const file of manifest) assert.equal(await exists(file), false)
    assert.equal(await exists(keep), true)
  } finally {
    for (const file of all) {
      const { error } = await client.storage.from(file.bucket).remove([file.path])
      if (error) throw error
    }
  }
  for (const file of all) assert.equal(await exists(file), false)
  fs.writeFileSync('../amida/review/implementation-account-storage-live-20261204.json', JSON.stringify({ date: '2026-12-04', localOnly: true, realStorage: true, buckets: files.map(f => f.bucket), interruptedAfterFirstBucket: true, remainingObjectsPreservedUntilRetry: true, retryIncludingMissingObjectsPassed: true, retainedReferencePreserved: true, cleanupVerified: true, limitations: ['Executor only; not account endpoint', 'Guard failure simulated; full DB lease integration pending', 'Source-row authorization and write freeze pending'] }, null, 2) + '\n')
  console.log('PASS local Storage: interruption, retry, retained reference, three buckets, cleanup')
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
