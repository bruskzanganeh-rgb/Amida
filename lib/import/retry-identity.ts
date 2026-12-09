import { createHash } from 'node:crypto'
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>JSON.stringify(key)+':'+canonical(v)).join(',') + '}'
  return JSON.stringify(value) ?? 'null'
}
export function importRetryIdentity(userId: string, companyId: string, fileId: string, type: string, metadata: unknown, bytes: Uint8Array) {
  const hex=createHash('sha256').update(canonical(['amida-import-v1',userId,companyId,fileId])).digest('hex')
  const id=`${hex.slice(0,8)}-${hex.slice(8,12)}-8${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`
  const fingerprint=createHash('sha256').update(canonical({type,metadata})).update('\0').update(bytes).digest('hex')
  return {id,fingerprint}
}
