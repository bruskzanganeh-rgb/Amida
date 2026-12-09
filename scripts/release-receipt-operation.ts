import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createServerClient} from '@supabase/ssr'
import {createClient} from '@supabase/supabase-js'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const shared=process.argv.includes('--shared'),api=process.argv.includes('--api'),colleague=process.argv.includes('--colleague')
 assert.ok(!(api&&colleague),'API keys retain owner-only receipt scope')
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY)
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const evidence=[]
 for(const role of ['free','owner','member']){
  const sharedId=randomUUID(),recoveryPath='receipts/retry-'+randomUUID()+'.txt';const account=accounts[role],name='TEST receipt operation '+randomUUID();const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const apiKeyId=randomUUID(),apiKey='ak_'+randomBytes(32).toString('hex')
  let editorAuth:ReturnType<typeof createServerClient>|null=null
  const editorJar=new Map<string,string>()
  let path:string|null=null;let originalPath:string|null=null
  try{
   if(api)sql(`INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('${apiKeyId}','${account.id}','TEST receipt operation','${createHash('sha256').update(apiKey).digest('hex')}','ak_test',ARRAY['write:expenses'])`)
   const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`)
   const currency=sql(`SELECT base_currency FROM companies WHERE id='${company}'`)
   if(colleague&&role!=='free'){
    const editor=accounts[role==='owner'?'member':'owner']
    assert.equal(sql(`SELECT company_id FROM company_members WHERE user_id='${editor.id}' AND removed_at IS NULL`),company)
    editorAuth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...editorJar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>editorJar.set(c.name,c.value))}})
    assert.ifError((await editorAuth.auth.signInWithPassword({email:editor.email,password:editor.password})).error)
   }

   assert.ifError((await admin.storage.from('expenses').upload(recoveryPath,Buffer.from('pending cleanup fixture'),{contentType:'text/plain'})).error)
   const recoveryUrl=admin.storage.from('expenses').getPublicUrl(recoveryPath).data.publicUrl
   sql(`INSERT INTO receipt_file_retirements(expense_id,user_id,company_id,old_url,created_at) VALUES('${randomUUID()}','${account.id}','${company}','${recoveryUrl}','2000-01-01')`)
   const fenced=await admin.rpc('begin_receipt_file_retirement',{p_path:recoveryPath});assert.ifError(fenced.error);assert.equal(fenced.data,true)

   const form=new FormData();for(const [k,v] of Object.entries({supplier:name,date:'2026-12-01',amount:'30',currency,forceSave:'true',request_id:randomUUID()}))form.set(k,v)
   form.set('file',new Blob(['local receipt operation fixture'],{type:'text/plain'}),'receipt.txt')
   const res=await fetch('http://127.0.0.1:3102/api/expenses/create-with-receipt',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form})
   assert.equal(res.status,200,await res.clone().text());const body=await res.json()
   path=decodeURIComponent(new URL(body.expense.attachment_url).pathname.split('/expenses/')[1]);assert.ok(path)
   assert.equal(sql(`SELECT count(*) FROM account_external_operations WHERE user_id='${account.id}' AND company_id='${company}' AND file_bucket='expenses' AND file_path='${path}' AND state='finished'`),'1')
   const file=await admin.storage.from('expenses').download(path);assert.ifError(file.error);assert.equal(await file.data!.text(),'local receipt operation fixture')
   // Simulate process termination after persistence but before journal completion.
   const quota=()=>fetch('http://127.0.0.1:3102/api/storage/quota',{headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
   sql(`UPDATE account_external_operations SET state='active',reserved_bytes=reserved_bytes+1 WHERE user_id='${account.id}' AND file_path='${path}'`)
   const mismatchedOperation=sql(`SELECT id FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${path}'`)
   const mismatch=await admin.rpc('confirm_external_receipt_upload',{p_user_id:account.id,p_operation_id:mismatchedOperation})
   assert.equal(mismatch.error?.code,'55000')
   assert.equal((await quota()).status,200)
   assert.equal(sql(`SELECT state FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${path}'`),'active')
   sql(`UPDATE account_external_operations SET reserved_bytes=reserved_bytes-1 WHERE user_id='${account.id}' AND file_path='${path}'`)
   assert.equal((await quota()).status,200)
   assert.equal(sql(`SELECT state FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${path}'`),'finished')
   sql(`UPDATE account_external_operations SET state='uncertain' WHERE user_id='${account.id}' AND file_path='${path}'`)
   const retried=await fetch('http://127.0.0.1:3102/api/expenses/create-with-receipt',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form})
   assert.equal(retried.status,200,await retried.clone().text());assert.equal((await retried.json()).expense.id,body.expense.id)
   assert.equal(sql(`SELECT count(*) FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${path}' AND state='finished'`),'1')
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'1')
   originalPath=path
   if(shared)sql(`INSERT INTO expenses(id,date,supplier,amount,user_id,company_id,attachment_url,file_size) SELECT '${sharedId}',date,'${name} shared',amount,user_id,company_id,attachment_url,file_size FROM expenses WHERE id='${body.expense.id}'`)
   const replacement=new FormData();replacement.set('file',new Blob(['replacement receipt fixture'],{type:'image/png'}),'replacement.png')
   const replaced=await fetch(`http://127.0.0.1:3102/api/${api?'v1/':''}expenses/${body.expense.id}/${api?'receipt':'attachment'}`,{method:'POST',headers:api?{authorization:'Bearer '+apiKey}:{cookie:[...(editorAuth?editorJar:jar)].map(([k,v])=>`${k}=${v}`).join('; ')},body:replacement})
   assert.equal(replaced.status,200,await replaced.clone().text())
   const newUrl=sql(`SELECT attachment_url FROM expenses WHERE id='${body.expense.id}'`)
   path=decodeURIComponent(new URL(newUrl).pathname.split('/expenses/')[1]);assert.notEqual(path,originalPath)
   assert.equal(sql(`SELECT count(*) FROM account_external_operations WHERE user_id='${account.id}' AND company_id='${company}' AND file_path='${path}' AND state='finished' AND upload_confirmed_at IS NOT NULL AND reserved_bytes=${Buffer.byteLength('replacement receipt fixture')}`),'1')
   const newFile=await admin.storage.from('expenses').download(path!);assert.ifError(newFile.error);assert.equal(await newFile.data!.text(),'replacement receipt fixture')
   assert.equal(sql(`SELECT count(*) FROM receipt_file_retirements WHERE expense_id='${body.expense.id}'`),'1')
   const oldFile=await admin.storage.from('expenses').download(originalPath!)
   if(shared)assert.ifError(oldFile.error);else assert.ok(oldFile.error)
   assert.ok((await admin.storage.from('expenses').download(recoveryPath)).error)
   assert.equal(sql(`SELECT count(*) FROM receipt_file_retirements WHERE user_id='${account.id}' AND old_url='${recoveryUrl}' AND removed_at IS NOT NULL`),'1')
   if(shared)sql(`UPDATE expenses SET attachment_url='${newUrl}' WHERE id='${sharedId}'`)
   const detached=await fetch(`http://127.0.0.1:3102/api/expenses/${body.expense.id}/attachment`,{method:'DELETE',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
   assert.equal(detached.status,200,await detached.clone().text())
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE id='${body.expense.id}' AND attachment_url IS NULL AND file_size IS NULL`),'1')
   const detachedFile=await admin.storage.from('expenses').download(path!)
   if(shared)assert.ifError(detachedFile.error);else assert.ok(detachedFile.error)
   evidence.push({role,persistedOperationRecoveredAfterCrash:true,mismatchedSizeNotReconciled:true,colleagueReplacement:!!editorAuth,apiKeyReplacement:api,detachConfirmedAndStorageAccountingCleared:true,sharedDetachProtected:shared,pendingCleanupRecoveredOnNextReplacement:true,replacementFileSaved:true,oldFileRetainedWhenShared:shared,oldFileRetiredWhenUnreferenced:!shared,oldReferenceJournaled:true,uncertainSavedReceiptReconciledOnRetry:true,realHttp:true,storedReceiptReadable:true,journalScopeAndPathConfirmed:true});console.log('PASS receipt operation',role)
  }finally{
   if(api)sql(`DELETE FROM api_keys WHERE id='${apiKeyId}'`)
   sql(`DELETE FROM expenses WHERE supplier='${name}' OR id='${sharedId}'`)
   if(path){assert.ifError((await admin.storage.from('expenses').remove([path])).error);sql(`DELETE FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${path}'; DELETE FROM receipt_file_retirements WHERE user_id='${account.id}' AND old_url LIKE '%/${path}'; DELETE FROM receipt_file_deletions WHERE path='${path}'`)}
   if(originalPath){
    assert.ifError((await admin.storage.from('expenses').remove([originalPath])).error)
    sql(`DELETE FROM account_external_operations WHERE user_id='${account.id}' AND file_path='${originalPath}'; DELETE FROM receipt_file_retirements WHERE user_id='${account.id}' AND old_url LIKE '%/${originalPath}'; DELETE FROM receipt_file_deletions WHERE path='${originalPath}'`)
   }
   assert.ifError((await admin.storage.from('expenses').remove([recoveryPath])).error)
   sql(`DELETE FROM receipt_file_retirements WHERE user_id='${account.id}' AND old_url LIKE '%/${recoveryPath}'; DELETE FROM receipt_file_deletions WHERE path='${recoveryPath}'`)
   if(editorAuth)await editorAuth.auth.signOut({scope:'local'})
   await auth.auth.signOut({scope:'local'})
  }
 }
 fs.writeFileSync(`../amida/review/implementation-receipt-operation${colleague?'-colleague':''}${api?'-api':''}${shared?'-shared':''}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence,limitation:'Storage/save journal only; not AI extraction, full D1 or account-deletion integration.'},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
