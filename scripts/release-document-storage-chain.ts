import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServerClient} from '@supabase/ssr'
import {createClient} from '@supabase/supabase-js'
import {PDFDocument} from 'pdf-lib'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const pdf=await PDFDocument.create();pdf.addPage().drawText('Amida local test only')
 const files=[{ext:'pdf',type:'application/pdf',bytes:Buffer.from(await pdf.save())},{ext:'png',type:'image/png',bytes:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')}]
 const cases=[]
 for(const role of ['free','pro','owner','member']){
  const jar=new Map<string,string>();const account=accounts[role]
  const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const prior=await client.from('company_documents').select('id,file_path').eq('user_id',account.id).like('file_name','TEST-storage-chain-%');assert.ifError(prior.error)
  for(const row of prior.data||[]){assert.ifError((await admin.storage.from('company-documents').remove([row.file_path])).error);const deleted=await client.from('company_documents').delete().eq('id',row.id).select('id');assert.ifError(deleted.error);assert.equal(deleted.data?.length,1)}
  try {for(const file of files){
   const fileId=randomUUID();const name=`TEST-storage-chain-${fileId}.${file.ext}`
   let path:string|undefined
   try{
    const form=new FormData();form.append('metadata',JSON.stringify([{id:fileId,type:'document',suggestedFilename:name,data:{category:'other',description:'Local chain verification',documentDate:'2026-12-05'}}]));form.append(`file_${fileId}`,new Blob([file.bytes],{type:file.type}),name)
    const response=await fetch('http://127.0.0.1:3102/api/import/batch',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form})
    const result=await response.json();assert.equal(response.status,200);assert.equal(result.summary?.succeeded,1,JSON.stringify(result))
    const saved=await client.from('company_documents').select('id,file_path,file_size,description').eq('id',result.results[0].id).single();assert.ifError(saved.error);path=saved.data!.file_path
    assert.equal(saved.data!.file_size,file.bytes.length);assert.equal(saved.data!.description,'Local chain verification')
    const signed=await client.storage.from('company-documents').createSignedUrl(path!,60);assert.ifError(signed.error)
    const downloaded=await fetch(signed.data!.signedUrl);assert.equal(downloaded.status,200)
    const actual=Buffer.from(await downloaded.arrayBuffer());assert.equal(createHash('sha256').update(actual).digest('hex'),createHash('sha256').update(file.bytes).digest('hex'))
    const outsiderAccount=accounts[role==='free'?'pro':'free']
    const outsider=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
    assert.ifError((await outsider.auth.signInWithPassword({email:outsiderAccount.email,password:outsiderAccount.password})).error)
    try{
     const hidden=await outsider.from('company_documents').select('id').eq('id',saved.data!.id);assert.ifError(hidden.error);assert.deepEqual(hidden.data,[])
     const denied=await outsider.from('company_documents').delete().eq('id',saved.data!.id).select('id');assert.ifError(denied.error);assert.deepEqual(denied.data,[])
     const deniedUrl=await outsider.storage.from('company-documents').createSignedUrl(path!,60);assert.ok(deniedUrl.error);assert.ok(!deniedUrl.data)
     const retained=await client.from('company_documents').select('id').eq('id',saved.data!.id).single();assert.ifError(retained.error)
    }finally{await outsider.auth.signOut({scope:'local'})}
    cases.push({role,type:file.ext,saved:true,readBack:true,signedDownloadMatches:true,otherCompanyReadDeleteDownloadDenied:true});console.log('PASS',role,file.ext)
   }finally{
    const rows=await client.from('company_documents').select('id,file_path').eq('file_name',name).eq('user_id',account.id);assert.ifError(rows.error)
    for(const row of rows.data||[]){assert.ifError((await admin.storage.from('company-documents').remove([row.file_path])).error);const deleted=await client.from('company_documents').delete().eq('id',row.id).select('id');assert.ifError(deleted.error);assert.equal(deleted.data?.length,1)}
   }
  }}finally{await client.auth.signOut({scope:'local'})}
 }
 fs.writeFileSync('../amida/review/implementation-document-storage-chain-20261205.json',JSON.stringify({scope:'Real local HTTP batch import, database read and signed storage download. Manual document metadata; no AI or browser UI tested.',cases,cleanup:true},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
