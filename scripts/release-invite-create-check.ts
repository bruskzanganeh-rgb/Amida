import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  const before=JSON.parse(sql(`SELECT coalesce(json_agg(id),'[]') FROM company_invitations WHERE invited_by='${account.id}'`)) as string[]
  try{
   await page.goto('http://127.0.0.1:3102/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
   const response=await page.request.post('http://127.0.0.1:3102/api/invitations/create',{data:{},headers:{origin:'http://127.0.0.1:3102'}})
   assert.equal(response.status(),200,'No-email invitation create must succeed')
   const data=await response.json();assert.ok(data.url);assert.equal(data.emailSent,false)
   evidence.push({role,noEmailCreate:true})
  }finally{
   const rows=JSON.parse(sql(`SELECT coalesce(json_agg(id),'[]') FROM company_invitations WHERE invited_by='${account.id}' AND invited_email IS NULL`)) as string[]
   for(const id of rows.filter(id=>!before.includes(id)))sql(`DELETE FROM company_invitations WHERE id='${id}'`)
  }
  fs.writeFileSync(`../amida/review/implementation-invite-create-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
