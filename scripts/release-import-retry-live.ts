import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createServerClient} from '@supabase/ssr'
import {createClient} from '@supabase/supabase-js'
import {PDFDocument} from 'pdf-lib'
import {importRetryIdentity} from '../lib/import/retry-identity'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).pro
 const jar=new Map<string,string>();const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const member=await client.from('company_members').select('company_id').eq('user_id',account.id).is('removed_at',null).single();assert.ifError(member.error)
 const company=member.data!.company_id
 const pdf=await PDFDocument.create();pdf.addPage().drawText('Synthetic retry verification');const bytes=Buffer.from(await pdf.save())
 const cases=[]
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-At','-c',q],{encoding:'utf8'}).trim()
 try{for(const type of ['document','expense','invoice'] as const){
  const fileId=randomUUID();const name=`TEST-retry-${fileId}.pdf`;const label=`TEST retry ${fileId}`
  const data=type==='document'?{category:'other',description:label,documentDate:'2026-12-05'}:type==='expense'?{date:'2026-12-05',supplier:label,subtotal:80,vatRate:25,vatAmount:20,total:100,currency:'SEK',category:'other'}:{invoiceNumber:0,clientName:label,selectedClientId:null,invoiceDate:'2026-12-05',dueDate:'2027-01-04',subtotal:80,vatRate:25,vatAmount:20,total:100}
  const identity=importRetryIdentity(account.id,company,fileId,type,{data,filename:name,mime:'application/pdf',suggestedFilename:name},bytes)
  const table=type==='document'?'company_documents':type==='expense'?'expenses':'invoices'
  const post=async(reviewed:unknown=data,kind:'document'|'expense'|'invoice'=type)=>{
   const form=new FormData();form.append('metadata',JSON.stringify([{id:fileId,type:kind,data:reviewed,suggestedFilename:name}]));form.append(`file_${fileId}`,new Blob([bytes],{type:'application/pdf'}),name)
   const response=await fetch('http://127.0.0.1:3102/api/import/batch',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form});assert.equal(response.status,200);return response.json()
  }
  try{
   const attempts=await Promise.all([post(),post()]);assert.ok(attempts.some(r=>r.summary.succeeded===1),JSON.stringify(attempts))
   const replay=await post();assert.equal(replay.summary.succeeded,1,JSON.stringify(replay));assert.equal(replay.results[0].id,identity.id)
   assert.equal(sql(`SELECT count(*) FROM public.${table} WHERE id='${identity.id}'`),'1')
   const changed=await post({...data,...(type==='document'?{description:'Changed'}:{total:101})});assert.equal(changed.summary.succeeded,0);assert.match(changed.results[0].error,/different details/)
   if(type==='document'){
    const switched=await post({date:'2026-12-05',supplier:label,subtotal:80,vatRate:25,vatAmount:20,total:100,currency:'SEK',category:'other'},'expense');assert.equal(switched.summary.succeeded,0);assert.equal(sql(`SELECT count(*) FROM public.expenses WHERE id='${identity.id}'`),'0')
   }
   if(type==='invoice')assert.equal(sql(`SELECT count(*) FROM public.clients WHERE name='${label}' AND company_id='${company}'`),'1')
   const removedPathColumn=type==='document'?'file_path':type==='expense'?'attachment_url':'original_pdf_url'
   const removedRaw=sql(`SELECT ${removedPathColumn} FROM public.${table} WHERE id='${identity.id}'`)
   const removedPath=type==='document'?removedRaw:decodeURIComponent(new URL(removedRaw).pathname.split('/expenses/')[1])
   assert.ifError((await admin.storage.from(type==='document'?'company-documents':'expenses').remove([removedPath])).error)
   sql(`DELETE FROM public.${table} WHERE id='${identity.id}' AND user_id='${account.id}'`)
   const afterDeletion=await post();assert.equal(afterDeletion.summary.succeeded,0);assert.match(afterDeletion.results[0].error,/already processed/)
   assert.equal(sql(`SELECT count(*) FROM public.${table} WHERE id='${identity.id}'`),'0')
   cases.push({type,concurrentAttempts:attempts.map(r=>r.summary.succeeded),replaySameId:true,oneRow:true,deletedItemNotRecreated:true,changedPayloadRejected:true,crossTypeRejected:type==='document'})
   console.log('PASS',type)
  }finally{
   const pathColumn=type==='document'?'file_path':type==='expense'?'attachment_url':'original_pdf_url'
   const raw=sql(`SELECT ${pathColumn} FROM public.${table} WHERE id='${identity.id}' AND user_id='${account.id}'`)
   if(raw){const path=type==='document'?raw:decodeURIComponent(new URL(raw).pathname.split('/expenses/')[1]);assert.ifError((await admin.storage.from(type==='document'?'company-documents':'expenses').remove([path])).error)}
   sql(`BEGIN; DELETE FROM public.${table} WHERE id='${identity.id}' AND user_id='${account.id}'; DELETE FROM public.import_item_identities WHERE id='${identity.id}' AND user_id='${account.id}'; DELETE FROM public.clients WHERE name='${label}' AND company_id='${company}' AND NOT EXISTS(SELECT 1 FROM public.invoices WHERE client_id=clients.id); COMMIT;`)
  }
 }}finally{await client.auth.signOut({scope:'local'})}
 fs.writeFileSync('../amida/review/implementation-import-retry-live-20261205.json',JSON.stringify({scope:'Real local HTTP/database/storage concurrency and replay, synthetic Pro fixtures. No AI or mail.',cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
