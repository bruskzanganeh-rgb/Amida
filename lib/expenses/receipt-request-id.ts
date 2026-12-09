import {createHash} from 'node:crypto'

/** Scope a retry identity to its creator, company, exact values and file bytes. */
export function receiptRequestId(requestId: string, userId: string, companyId: string, values: unknown, file: Uint8Array | null) {
 const hash=createHash('sha256').update(JSON.stringify([requestId,userId,companyId,values]))
 if(file) hash.update(file)
 const hex=hash.digest('hex').slice(0,32)
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20)}`
}
