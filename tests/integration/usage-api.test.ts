import {cleanupAbandonedReceipt} from '@/lib/expenses/cleanup-abandoned-receipt'
import {confirmReceiptReplacement} from '@/lib/expenses/confirm-receipt-replacement'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {TEST_COMPANY_ID,OTHER_COMPANY_ID,OTHER_USER_ID} from './local-config'
import {BASE_URL} from './local-config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { authFetch, resetUsageTracking, setTestPlan, getAdminClient, TEST_OWNER_ID } from './helpers'

describe('POST /api/usage/increment', () => {
  beforeAll(async () => {
    await resetUsageTracking()
    await setTestPlan('free') // Free tier: 5 invoices, 3 scans
  })

  afterAll(async () => {
    await resetUsageTracking()
    await setTestPlan('pro') // Restore to pro for other tests
  })

  it('returns 401 without auth', async () => {
    const res = await fetch(`${BASE_URL}/api/usage/increment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'invoice' }),
    })
    expect(res.status).toBe(401)
  })

  it('increments invoice count', async () => {
    const res = await authFetch('/api/usage/increment', {
      method: 'POST',
      body: JSON.stringify({ type: 'invoice' }),
    })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    const {data:usage,error}=await getAdminClient().from('usage_tracking').select('invoice_count').eq('user_id',TEST_OWNER_ID).single()
    expect(error).toBeNull();expect(usage?.invoice_count).toBe(1)
  })

  it('returns 400 for invalid type', async () => {
    const res = await authFetch('/api/usage/increment', {
      method: 'POST',
      body: JSON.stringify({ type: 'invalid' }),
    })
    expect(res.status).toBe(400)
  })

  it('returns 403 when free tier limit reached', async () => {
    await resetUsageTracking()
    const tiers=await (await fetch(`${BASE_URL}/api/config/tiers`)).json()
    const limit=tiers.free.invoiceLimit
    expect(Number.isInteger(limit)&&limit>0&&limit<100).toBe(true)
    for (let i = 0; i < limit; i++) {
      const accepted=await authFetch('/api/usage/increment', {method:'POST',body:JSON.stringify({type:'invoice'})})
      expect(accepted.status).toBe(200)
    }

    // The first request above the actual configured limit must be blocked
    const res = await authFetch('/api/usage/increment', {
      method: 'POST',
      body: JSON.stringify({ type: 'invoice' }),
    })
    expect(res.status).toBe(403)
  })
  it('keeps the configured ceiling under concurrent requests', async () => {
    await resetUsageTracking()
    const tiers=await (await fetch(`${BASE_URL}/api/config/tiers`)).json()
    const limit=tiers.free.invoiceLimit
    expect(Number.isInteger(limit)&&limit>0&&limit<100).toBe(true)
    const results=await Promise.all(Array.from({length:limit+5},()=>authFetch('/api/usage/increment',{method:'POST',body:JSON.stringify({type:'invoice'})})))
    expect(results.filter(r=>r.status===200)).toHaveLength(limit)
    expect(results.filter(r=>r.status===403)).toHaveLength(5)
    const {data,error}=await getAdminClient().from('usage_tracking').select('invoice_count').eq('user_id',TEST_OWNER_ID).single()
    expect(error).toBeNull();expect(data?.invoice_count).toBe(limit)
  })

})

it('reads empty storage for the fresh account with actual server permissions',async()=>{
 const response=await authFetch('/api/storage/quota')
 expect(response.status).toBe(200)
 const data=await response.json()
 expect(data.usedBytes).toBe(0)
 expect(data.limitBytes).toBeGreaterThan(0)
})

it('counts more than one REST page and excludes another account',async()=>{
 const marker=randomUUID(),expenseId=randomUUID()
 const sql=(query:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query],{stdio:'pipe'})
 try {
  sql(`INSERT INTO company_documents(company_id,user_id,file_name,file_path,file_size) SELECT '${TEST_COMPANY_ID}','${TEST_OWNER_ID}','${marker}','${marker}/'||n,1024 FROM generate_series(1,1101) n;
  INSERT INTO company_documents(company_id,user_id,file_name,file_path,file_size) VALUES('${OTHER_COMPANY_ID}','${OTHER_USER_ID}','${marker}','${marker}/other',9000000);`)
  const response=await authFetch('/api/storage/quota')
  expect(response.status).toBe(200)
  expect((await response.json()).usedBytes).toBe(1101*1024)
  await setTestPlan('free')
  const tiers=await (await fetch(`${BASE_URL}/api/config/tiers`)).json()
  const limit=tiers.free.storageMb*1024*1024
  expect(limit).toBeGreaterThan(1101*1024+100)
  sql(`INSERT INTO company_documents(company_id,user_id,file_name,file_path,file_size) VALUES('${TEST_COMPANY_ID}','${TEST_OWNER_ID}','${marker}','${marker}/near-limit',${limit-1101*1024-100})`)
  sql(`INSERT INTO expenses(id,company_id,user_id,date,supplier,amount) VALUES('${expenseId}','${TEST_COMPANY_ID}','${TEST_OWNER_ID}','2026-12-01','${marker}',1)`)
  const boundary='amida-quota-test-'+marker
  const multipart=`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="quota-check.png"\r\nContent-Type: image/png\r\n\r\n${'x'.repeat(101)}\r\n--${boundary}--\r\n`
  // Existing expense fixture; rejection must happen before storage upload.
  const upload=await authFetch('/api/expenses/'+expenseId+'/attachment',{method:'POST',body:multipart,headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},signal:AbortSignal.timeout(15000)})
  expect(upload.status).toBe(403)
  for(const [bytes,allowed] of [[100,true],[101,false]] as const){
   const check=await authFetch(`/api/storage/quota?incomingBytes=${bytes}`)
   expect(check.status).toBe(200)
   expect((await check.json()).allowed).toBe(allowed)
  }
  expect((await authFetch('/api/storage/quota?incomingBytes=-1')).status).toBe(400)


 } finally {await setTestPlan('pro');sql(`DELETE FROM expenses WHERE id='${expenseId}'; DELETE FROM company_documents WHERE file_name='${marker}' AND user_id IN ('${TEST_OWNER_ID}','${OTHER_USER_ID}')`)}
})

it('atomically reserves capacity and retains uncertain uploads',async()=>{
 const admin=getAdminClient(),ids:string[]=[]
 const begin=async()=>{const r=await admin.rpc('begin_account_external_operation',{p_user_id:TEST_OWNER_ID,p_kind:'storage'});expect(r.error).toBeNull();ids.push(r.data);return r.data as string}
 const reserve=(id:string)=>admin.rpc('reserve_operation_storage',{p_user_id:TEST_OWNER_ID,p_operation_id:id,p_bytes:60,p_limit:100})
 const finish=(id:string,confirmed:boolean)=>admin.rpc('finish_account_external_operation',{p_user_id:TEST_OWNER_ID,p_operation_id:id,p_confirmed:confirmed})
 try {
  const pair=await Promise.all([begin(),begin()])
  const results=await Promise.all(pair.map(reserve))
  results.forEach(r=>expect(r.error).toBeNull())
  expect(results.map(r=>r.data).sort()).toEqual([false,true])
  const winner=pair[results.findIndex(r=>r.data===true)],loser=pair[results.findIndex(r=>r.data===false)]
  expect((await reserve(winner)).data).toBe(true) // Same operation retry does not reserve twice.
  expect((await finish(winner,false)).error).toBeNull()
  expect((await reserve(loser)).data).toBe(false) // Timeout is not proof of removal.
  expect((await finish(winner,true)).error).toBeNull()
  expect((await reserve(loser)).data).toBe(true)
  const wrongOwner=await admin.rpc('reserve_operation_storage',{p_user_id:OTHER_USER_ID,p_operation_id:loser,p_bytes:60,p_limit:100})
  expect(wrongOwner.error?.code).toBe('42501')
 } finally {
  // No files were uploaded; every fixture outcome is known.
  for(const id of ids)expect((await finish(id,true)).error).toBeNull()
 }
})

it('confirms only the exact persisted replacement and account scope',async()=>{
 const id=randomUUID(),url=process.env.NEXT_PUBLIC_SUPABASE_URL+'/storage/v1/object/public/expenses/receipts/'+id+'.png'
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{stdio:'pipe'})
 try {
  sql(`INSERT INTO expenses(id,company_id,user_id,date,supplier,amount,attachment_url,file_size) VALUES('${id}','${TEST_COMPANY_ID}','${TEST_OWNER_ID}','2026-12-01','TEST replacement readback',1,'${url}',123)`)
  const expected={expenseId:id,userId:TEST_OWNER_ID,companyId:TEST_COMPANY_ID,url,bytes:123}
  expect(await confirmReceiptReplacement(getAdminClient(),expected)).toBe(true)
  for(const change of [{companyId:OTHER_COMPANY_ID},{userId:OTHER_USER_ID},{bytes:124},{url:url+'other'},{expenseId:randomUUID()}]){
   expect(await confirmReceiptReplacement(getAdminClient(),{...expected,...change})).toBe(false)
  }
 } finally {sql(`DELETE FROM expenses WHERE id='${id}'`)}
})

it('fences late receipt saves before removing an abandoned confirmed upload',async()=>{
 const admin=getAdminClient(),expenseId=randomUUID(),path='receipts/abandoned-'+randomUUID()+'.txt'
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{stdio:'pipe'})
 const begun=await admin.rpc('begin_account_external_operation',{p_user_id:TEST_OWNER_ID,p_kind:'storage'})
 expect(begun.error).toBeNull()
 const args={p_user_id:TEST_OWNER_ID,p_operation_id:begun.data}
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL+'/storage/v1/object/public/expenses/'+path
 const insert=`INSERT INTO expenses(id,company_id,user_id,date,supplier,amount,attachment_url,file_size) VALUES('${expenseId}','${TEST_COMPANY_ID}','${TEST_OWNER_ID}','2026-12-01','TEST abandoned receipt',1,'${url}',7)`
 try {
  expect((await admin.rpc('reserve_operation_storage',{...args,p_bytes:7,p_limit:100})).data).toBe(true)
  expect((await admin.rpc('record_account_external_file',{...args,p_company_id:TEST_COMPANY_ID,p_bucket:'expenses',p_path:path})).data).toBe(true)
  expect((await admin.storage.from('expenses').upload(path,Buffer.from('receipt'),{contentType:'text/plain'})).error).toBeNull()
  // Active uploads cannot be selected for cleanup.
  expect((await admin.rpc('begin_abandoned_receipt_cleanup',args)).data).toBeNull()
  expect((await admin.rpc('confirm_external_receipt_upload',args)).data).toBe(true)
  expect((await admin.rpc('pending_abandoned_receipt_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  // Only confirmed uploads become eligible after the persistence deadline.
  sql(`UPDATE account_external_operations SET upload_confirmed_at=clock_timestamp()-interval '16 minutes' WHERE id='${begun.data}'`)
  expect((await admin.rpc('pending_abandoned_receipt_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([begun.data])
  expect((await admin.rpc('pending_abandoned_receipt_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  sql(`UPDATE account_external_operations SET cleanup_attempted_at=NULL WHERE id='${begun.data}'`)

  expect((await admin.rpc('finish_account_external_operation',{...args,p_confirmed:false})).data).toBe(true)
  sql(insert)
  expect((await admin.rpc('begin_abandoned_receipt_cleanup',args)).data).toBeNull()
  expect((await admin.storage.from('expenses').download(path)).error).toBeNull()
  sql(`DELETE FROM expenses WHERE id='${expenseId}'`)
  expect((await admin.rpc('begin_abandoned_receipt_cleanup',args)).data).toBe(path)
  expect((await admin.rpc('finish_abandoned_receipt_cleanup',args)).data).toBe(false)
  expect(()=>sql(insert)).toThrow(/Receipt file is being retired/)
  const failedStorage={rpc:admin.rpc.bind(admin),storage:{from:()=>({remove:async()=>({error:{message:'simulated outage'}})})}}
  expect(await cleanupAbandonedReceipt(failedStorage as never,TEST_OWNER_ID,begun.data)).toBe(false)
  expect((await admin.storage.from('expenses').download(path)).error).toBeNull()
  const claimed=await admin.rpc('pending_abandoned_receipt_cleanup',{p_user_id:TEST_OWNER_ID})
  expect(claimed.error).toBeNull();expect(claimed.data).toEqual([begun.data])
  expect((await admin.rpc('pending_abandoned_receipt_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  sql(`UPDATE account_external_operations SET cleanup_attempted_at='2000-01-01' WHERE id='${begun.data}'`)
  expect((await authFetch('/api/storage/quota')).status).toBe(200)
  expect(sql(`SELECT state FROM account_external_operations WHERE id='${begun.data}'`).toString().trim()).toBe('finished')

  expect((await admin.storage.from('expenses').download(path)).error).not.toBeNull()
 } finally {
  await admin.storage.from('expenses').remove([path])
  sql(`DELETE FROM expenses WHERE id='${expenseId}'; DELETE FROM account_external_operations WHERE id='${begun.data}'; DELETE FROM receipt_file_retirements WHERE old_url='${url}'; DELETE FROM receipt_file_deletions WHERE path='${path}'`)
 }
})

// A newly selected file gets its own ID in the import screen, even for the same PDF.
function separateUpload(body: string, previousId: string) {
  const id = randomUUID()
  return body.replace(`"id":"${previousId}"`, `"id":"${id}"`)
    .replace(`name="file_${previousId}"`, `name="file_${id}"`)
}

it('imports same-named receipts into separate files and records their sizes',async()=>{
 const marker='batch-'+randomUUID(),admin=getAdminClient()
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 try {
  for(const text of ['first receipt','second receipt','duplicate receipt','invalid date receipt']){
   const skip=text==='duplicate receipt'
   const invalid=text==='invalid date receipt'
   const fileId=randomUUID()
   const metadata=[{id:fileId,type:'expense',suggestedFilename:marker,data:{date:invalid?'2026-99-99':'2026-12-01',supplier:marker,subtotal:10,vatRate:25,vatAmount:2.5,total:12.5,currency:'SEK',category:'other'}}]
   const boundary='batch-boundary-'+randomUUID()
   const body=`--${boundary}\r\nContent-Disposition: form-data; name="skipDuplicates"\r\n\r\n${skip}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file_${fileId}"; filename="receipt.pdf"\r\nContent-Type: application/pdf\r\n\r\n${text}\r\n--${boundary}--\r\n`
   const response=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body})
   expect(response.status).toBe(200)
   const result=await response.json()
   if(invalid){expect(result.results[0].error).toContain('Check date');continue}
   expect(result.summary.succeeded,JSON.stringify(result.results)).toBe(skip?0:1)
   if(skip)expect(result.results[0].skippedAsDuplicate).toBe(true)
  }
  const rows=JSON.parse(sql(`SELECT json_agg(json_build_object('url',attachment_url,'size',file_size,'net',subtotal,'tax',vat_amount,'rate',vat_rate,'total',amount)) FROM expenses WHERE supplier='${marker}' AND user_id='${TEST_OWNER_ID}'`)) as {url:string;size:number;net:number;tax:number;rate:number;total:number}[]
  expect(rows).toHaveLength(2);expect(new Set(rows.map(r=>r.url)).size).toBe(2)
  expect(Number(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`))).toBe(2)
  const contents=[]
  for(const row of rows){
   expect([row.net,row.tax,row.rate,row.total]).toEqual([10,2.5,25,12.5])
   const path=new URL(row.url).pathname.split('/expenses/')[1]
   const operation=JSON.parse(sql(`SELECT json_build_object('state',state,'bytes',reserved_bytes,'verified',upload_confirmed_at IS NOT NULL) FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`))
   expect(operation).toEqual({state:'finished',bytes:row.size,verified:true})
   const file=await admin.storage.from('expenses').download(path)
   expect(file.error).toBeNull()
   const text=await file.data!.text();expect(row.size).toBe(Buffer.byteLength(text));contents.push(text)
  }
  expect(contents.sort()).toEqual(['first receipt','second receipt'])
 } finally {
  const paths=JSON.parse(sql(`SELECT coalesce(json_agg(name),'[]') FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`)) as string[]
  if(paths.length)expect((await admin.storage.from('expenses').remove(paths)).error).toBeNull()
  sql(`DELETE FROM expenses WHERE supplier='${marker}' AND user_id='${TEST_OWNER_ID}'`)
 }
})

it('imports a document with its reviewed fields and original file',async()=>{
 const marker='document-'+randomUUID(),admin=getAdminClient()
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 try {
  const metadata=[{id:'doc',type:'document',suggestedFilename:marker,data:{category:'other',description:marker,documentDate:'2026-12-01'}}]
  const boundary='document-boundary-'+randomUUID(),content='local document fixture'
  const body=`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file_doc"; filename="${marker}.pdf"\r\nContent-Type: application/pdf\r\n\r\n${content}\r\n--${boundary}--\r\n`
  const response=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body})
  expect(response.status).toBe(200)
  const result=await response.json()
  expect(result.summary.succeeded,JSON.stringify(result.results)).toBe(1)
  const row=JSON.parse(sql(`SELECT row_to_json(d) FROM company_documents d WHERE description='${marker}' AND user_id='${TEST_OWNER_ID}'`))
  expect(row.company_id).toBe(TEST_COMPANY_ID)
  expect(row.file_size).toBe(Buffer.byteLength(content))
  expect(row.document_date).toBe('2026-12-01')
  expect(row.category).toBe('other')
  const file=await admin.storage.from('company-documents').download(row.file_path)
  expect(file.error).toBeNull();expect(await file.data!.text()).toBe(content)
  const operation=JSON.parse(sql(`SELECT json_build_object('state',state,'bytes',reserved_bytes) FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`))
  expect(operation).toEqual({state:'finished',bytes:row.file_size})
  expect(sql(`SELECT upload_confirmed_at IS NOT NULL FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`)).toBe('t')
  // Simulate process interruption after persistence but before journal completion.
  sql(`UPDATE account_external_operations SET state='active',reserved_bytes=reserved_bytes+1 WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`)
  expect((await authFetch('/api/storage/quota')).status).toBe(200)
  expect(sql(`SELECT state FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`)).toBe('active')
  sql(`UPDATE account_external_operations SET reserved_bytes=reserved_bytes-1 WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`)
  expect((await authFetch('/api/storage/quota')).status).toBe(200)
  expect(sql(`SELECT state FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${row.file_path}'`)).toBe('finished')
  expect((await admin.storage.from('company-documents').download(row.file_path)).error).toBeNull()

  const invalidBody=separateUpload(body,'doc').replace('"category":"other"','"category":"invalid-test-category"')
  const failed=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:invalidBody})
  expect((await failed.json()).summary.failed).toBe(1)
  expect(Number(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='company-documents' AND name LIKE '%${marker}%'`))).toBe(1)
  const retiredPath=sql(`SELECT path FROM document_file_deletions WHERE path LIKE '%${marker}%'`)
  expect(retiredPath).toContain(marker)
  expect(()=>sql(`INSERT INTO company_documents(company_id,user_id,file_name,file_path) VALUES('${TEST_COMPANY_ID}','${TEST_OWNER_ID}','late-save','${retiredPath}')`)).toThrow(/Document file is being retired/)
  expect(sql(`SELECT state FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${retiredPath}'`)).toBe('finished')
  await setTestPlan('free')
  const tiers=await (await fetch(`${BASE_URL}/api/config/tiers`)).json()
  const limit=tiers.free.storageMb*1024*1024
  sql(`INSERT INTO company_documents(company_id,user_id,file_name,file_path,file_size,description) VALUES('${TEST_COMPANY_ID}','${TEST_OWNER_ID}','quota fixture','${marker}/quota',${limit-row.file_size},'${marker}')`)
  const denied=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:separateUpload(body,'doc')})
  const deniedResult=await denied.json()
  expect(deniedResult.summary.succeeded).toBe(0)
  expect(deniedResult.results[0].error).toContain('Storage limit reached')
  expect(Number(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='company-documents' AND name LIKE '%${marker}%'`))).toBe(1)

 } finally {
  await setTestPlan('pro')
  const paths=JSON.parse(sql(`SELECT coalesce(json_agg(name),'[]') FROM storage.objects WHERE bucket_id='company-documents' AND name LIKE '%${marker}%'`)) as string[]
  if(paths.length)expect((await admin.storage.from('company-documents').remove(paths)).error).toBeNull()
  sql(`DELETE FROM company_documents WHERE description='${marker}' AND user_id='${TEST_OWNER_ID}'; DELETE FROM document_file_deletions WHERE path LIKE '%${marker}%'`)
 }
})

it('retries failed document cleanup without releasing a live file reservation',async()=>{
 const admin=getAdminClient(),path=TEST_OWNER_ID+'/retry-'+randomUUID()+'.pdf'
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 const begin=await admin.rpc('begin_account_external_operation',{p_user_id:TEST_OWNER_ID,p_kind:'storage'})
 expect(begin.error).toBeNull()
 const args={p_user_id:TEST_OWNER_ID,p_operation_id:begin.data}
 try {
  expect((await admin.rpc('reserve_operation_storage',{...args,p_bytes:7,p_limit:100})).data).toBe(true)
  expect((await admin.rpc('record_account_external_file',{...args,p_company_id:TEST_COMPANY_ID,p_bucket:'company-documents',p_path:path})).data).toBe(true)
  expect((await admin.storage.from('company-documents').upload(path,Buffer.from('fixture'),{contentType:'application/pdf'})).error).toBeNull()
  expect((await admin.rpc('pending_abandoned_document_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  expect((await admin.rpc('confirm_external_document_upload',args)).data).toBe(true)
  expect((await admin.rpc('pending_abandoned_document_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  sql(`UPDATE account_external_operations SET upload_confirmed_at=clock_timestamp()-interval '16 minutes' WHERE id='${begin.data}'`)
  expect((await admin.rpc('pending_abandoned_document_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([begin.data])
  expect((await admin.rpc('pending_abandoned_document_cleanup',{p_user_id:TEST_OWNER_ID})).data).toEqual([])
  const {cleanupAbandonedDocument}=await import('@/lib/documents/cleanup-abandoned-document')
  const failedStorage={rpc:admin.rpc.bind(admin),storage:{from:()=>({remove:async()=>({error:{message:'simulated outage'}})})}}
  expect(await cleanupAbandonedDocument(failedStorage as never,TEST_OWNER_ID,begin.data)).toBe(false)
  expect((await admin.storage.from('company-documents').download(path)).error).toBeNull()
  expect((await admin.rpc('finish_abandoned_document_cleanup',args)).data).toBe(false)
  expect(sql(`SELECT state FROM account_external_operations WHERE id='${begin.data}'`)).toBe('uncertain')
  sql(`UPDATE account_external_operations SET cleanup_attempted_at='2000-01-01' WHERE id='${begin.data}'`)
  expect((await authFetch('/api/storage/quota')).status).toBe(200)
  expect((await admin.storage.from('company-documents').download(path)).error).not.toBeNull()
  expect(sql(`SELECT state FROM account_external_operations WHERE id='${begin.data}'`)).toBe('finished')
 } finally {
  await admin.storage.from('company-documents').remove([path])
  sql(`DELETE FROM account_external_operations WHERE id='${begin.data}'; DELETE FROM document_file_deletions WHERE path='${path}'`)
 }
})

it('imports reviewed invoice values and accounts for its original file',async()=>{
 const marker='invoice-'+randomUUID(),clientId=randomUUID(),foreignClientId=randomUUID(),admin=getAdminClient(),rejectConstraint='test_import_'+randomUUID().replaceAll('-','')
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 try {
  sql(`INSERT INTO clients(id,user_id,company_id,name) VALUES('${clientId}','${TEST_OWNER_ID}','${TEST_COMPANY_ID}','${marker}')`)
  sql(`INSERT INTO clients(id,user_id,company_id,name) VALUES('${foreignClientId}','${OTHER_USER_ID}','${OTHER_COMPANY_ID}','${marker}-foreign')`)
  const metadata=[{id:'invoice',type:'invoice',suggestedFilename:marker,data:{invoiceNumber:8123,selectedClientId:clientId,clientName:marker,invoiceDate:'2026-12-01',dueDate:'2026-12-31',subtotal:100,vatRate:25,vatAmount:25,total:125}}]
  const boundary='invoice-boundary-'+randomUUID(),content='local invoice fixture'
  const body=`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file_invoice"; filename="${marker}.pdf"\r\nContent-Type: application/pdf\r\n\r\n${content}\r\n--${boundary}--\r\n`
  const response=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body})
  expect(response.status).toBe(200)
  const result=await response.json()
  expect(result.summary.succeeded,JSON.stringify(result.results)).toBe(1)
  const row=JSON.parse(sql(`SELECT row_to_json(i) FROM invoices i WHERE client_id='${clientId}'`))
  expect([row.invoice_number,row.subtotal,row.vat_amount,row.total]).toEqual([8123,100,25,125])
  expect(row.company_id).toBe(TEST_COMPANY_ID);expect(row.user_id).toBe(TEST_OWNER_ID)
  expect(row.status).toBe('paid');expect(row.imported_from_pdf).toBe(true)
  const path=new URL(row.original_pdf_url).pathname.split('/expenses/')[1]
  const file=await admin.storage.from('expenses').download(path)
  expect(file.error).toBeNull();expect(await file.data!.text()).toBe(content)
  const operation=JSON.parse(sql(`SELECT json_build_object('state',state,'bytes',reserved_bytes,'verified',upload_confirmed_at IS NOT NULL) FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`))
  expect(operation).toEqual({state:'finished',bytes:Buffer.byteLength(content),verified:true})
  sql(`UPDATE account_external_operations SET state='active',reserved_bytes=reserved_bytes+1 WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`)
  expect((await authFetch('/api/storage/quota')).status).toBe(200)
  expect(sql(`SELECT state FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`)).toBe('active')
  sql(`UPDATE account_external_operations SET reserved_bytes=reserved_bytes-1 WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`)
  const quota=await (await authFetch('/api/storage/quota')).json()
  expect(quota.usedBytes).toBe(Buffer.byteLength(content))
  expect(sql(`SELECT state FROM account_external_operations WHERE user_id='${TEST_OWNER_ID}' AND file_path='${path}'`)).toBe('finished')
  const foreign=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:separateUpload(body,'invoice').replace(clientId,foreignClientId).replace('"invoiceNumber":8123','"invoiceNumber":8129')})
  const foreignResult=await foreign.json()
  expect(foreignResult.summary.failed).toBe(1)
  expect(foreignResult.results[0].error).toContain('Client unavailable')
  expect(Number(sql(`SELECT count(*) FROM invoices WHERE client_id='${foreignClientId}'`))).toBe(0)
  const newClientBody=separateUpload(body,'invoice').replace(`"selectedClientId":"${clientId}"`,'"selectedClientId":null').replace(`"clientName":"${marker}"`,`"clientName":"${marker}-new"`).replace('"invoiceNumber":8123','"invoiceNumber":8130')
  sql(`ALTER TABLE invoices ADD CONSTRAINT ${rejectConstraint} CHECK(invoice_number<>8130 OR total<>126) NOT VALID`)
  const failedNew=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:newClientBody.replace('"total":125','"total":126')})
  expect((await failedNew.json()).summary.failed).toBe(1)
  expect(Number(sql(`SELECT count(*) FROM clients WHERE name='${marker}-new'`))).toBe(0)
  const invalidBody=separateUpload(body,'invoice').replace('"invoiceNumber":8123','"invoiceNumber":8125').replace('"dueDate":"2026-12-31"','"dueDate":"2026-99-99"')
  const failed=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:invalidBody})
  expect((await failed.json()).summary.failed).toBe(1)
  expect(Number(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`))).toBe(1)
  expect(Number(sql(`SELECT count(*) FROM invoices WHERE client_id='${clientId}'`))).toBe(1)

  sql(`INSERT INTO invoices(client_id,company_id,user_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,original_pdf_url) VALUES('${clientId}','${TEST_COMPANY_ID}','${TEST_OWNER_ID}',8124,'2026-12-01','2026-12-31',100,25,25,125,'${row.original_pdf_url}')`)
  expect((await (await authFetch('/api/storage/quota')).json()).usedBytes).toBe(Buffer.byteLength(content))
  await setTestPlan('free')
  const tiers=await (await fetch(`${BASE_URL}/api/config/tiers`)).json()
  const limit=tiers.free.storageMb*1024*1024
  sql(`INSERT INTO company_documents(company_id,user_id,file_name,file_path,file_size,description) VALUES('${TEST_COMPANY_ID}','${TEST_OWNER_ID}','quota fixture','${marker}/quota',${limit-Buffer.byteLength(content)},'${marker}')`)
  const denied=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:separateUpload(body,'invoice').replace('"invoiceNumber":8123','"invoiceNumber":8126')})
  const denial=await denied.json()
  expect(denial.results[0].error).toContain('Storage limit reached')
  expect(Number(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`))).toBe(1)
  await setTestPlan('pro')
  const importedNew=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:newClientBody})
  const importedNewResult=await importedNew.json()
  expect(importedNewResult.summary.succeeded,JSON.stringify(importedNewResult.results)).toBe(1)
  expect(importedNewResult.results[0].createdClient).toBe(marker+'-new')
  expect(Number(sql(`SELECT count(*) FROM invoices i JOIN clients c ON c.id=i.client_id WHERE c.name='${marker}-new' AND i.invoice_number=8130`))).toBe(1)
  const concurrent=await Promise.all([1,2].map(()=>authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body:separateUpload(body,'invoice').replace('"invoiceNumber":8123','"invoiceNumber":0')})))
  for(const response of concurrent){const result=await response.json();expect(result.summary.succeeded,JSON.stringify(result.results)).toBe(1)}
  expect(JSON.parse(sql(`SELECT json_agg(invoice_number ORDER BY invoice_number) FROM invoices WHERE client_id='${clientId}' AND invoice_number>8130`))).toEqual([8131,8132])


 } finally {
  await setTestPlan('pro')
  const paths=JSON.parse(sql(`SELECT coalesce(json_agg(name),'[]') FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`)) as string[]
  if(paths.length)expect((await admin.storage.from('expenses').remove(paths)).error).toBeNull()
  sql(`ALTER TABLE invoices DROP CONSTRAINT IF EXISTS ${rejectConstraint}; DELETE FROM invoices WHERE client_id IN(SELECT id FROM clients WHERE name LIKE '${marker}%'); DELETE FROM clients WHERE name LIKE '${marker}%'; DELETE FROM company_documents WHERE description='${marker}'; DELETE FROM receipt_file_deletions WHERE path LIKE '%${marker}%'`)
 }
})

it('reuses new automatic clients in a batch but preserves explicit create-new choice',async()=>{
 const marker='batch-client-'+randomUUID(),admin=getAdminClient()
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 try {
  const metadata=[1,2,3,4].map(n=>({id:String(n),type:'invoice',suggestedFilename:marker+'-'+n,data:{invoiceNumber:9000+n,clientName:marker,invoiceDate:n===4?'2026-02-29':'2026-12-01',dueDate:'2026-12-31',subtotal:100,vatRate:25,vatAmount:25,total:125,...(n===3?{selectedClientId:null}:{})}}))
  const boundary='batch-clients-'+randomUUID()
  let body=`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`
  for(const item of metadata)body+=`--${boundary}\r\nContent-Disposition: form-data; name="file_${item.id}"; filename="${item.suggestedFilename}.pdf"\r\nContent-Type: application/pdf\r\n\r\nfixture ${item.id}\r\n`
  body+=`--${boundary}--\r\n`
  const response=await authFetch('/api/import/batch',{method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`},body})
  const result=await response.json()
  expect(result.summary.succeeded,JSON.stringify(result.results)).toBe(3)
  expect(result.results.map((r:{createdClient?:string})=>Boolean(r.createdClient))).toEqual([true,false,true,false])
  expect(result.results[3].error).toContain('Check invoiceDate')
  const rows=JSON.parse(sql(`SELECT json_agg(json_build_object('number',i.invoice_number,'client',i.client_id) ORDER BY i.invoice_number) FROM invoices i JOIN clients c ON c.id=i.client_id WHERE c.name='${marker}'`))
  expect(rows).toHaveLength(3)
  expect(rows[0].client).toBe(rows[1].client);expect(rows[2].client).not.toBe(rows[0].client)
  expect(Number(sql(`SELECT count(*) FROM clients WHERE name='${marker}'`))).toBe(2)
 } finally {
  const paths=JSON.parse(sql(`SELECT coalesce(json_agg(name),'[]') FROM storage.objects WHERE bucket_id='expenses' AND name LIKE '%${marker}%'`)) as string[]
  if(paths.length)expect((await admin.storage.from('expenses').remove(paths)).error).toBeNull()
  sql(`DELETE FROM invoices WHERE client_id IN(SELECT id FROM clients WHERE name='${marker}'); DELETE FROM clients WHERE name='${marker}'`)
 }
})
