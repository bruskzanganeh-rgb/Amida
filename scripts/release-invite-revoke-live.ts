import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
const lit=(s:string)=>"'"+s.replaceAll("'","''")+"'"
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'owner'
 assert.ok(['owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const original=JSON.parse(sql(`SELECT row_to_json(x) FROM (SELECT m.id,m.company_id,m.full_name,c.gig_visibility,s.show_only_my_data FROM company_members m JOIN companies c ON c.id=m.company_id JOIN company_settings s ON s.user_id=m.user_id WHERE m.user_id=${lit(account.id)} AND m.removed_at IS NULL) x`))
 const fixtures:string[]=[]
 const browser=await chromium.launch({headless:true})
 try{
  const context=await browser.newContext({reducedMotion:"reduce"})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  const evidence=[]
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   console.log('OPEN',width)
   const id=randomUUID();fixtures.push(id)
   sql(`INSERT INTO company_invitations(id,company_id,invited_by,invited_email) VALUES (${lit(id)},${lit(original.company_id)},${lit(account.id)},'release-revoke-test@amida.example')`)
   let failRead=true
   await page.route('**/rest/v1/company_invitations?*',async route=>{
    if(failRead && route.request().method()==='GET')await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Temporary read failure'})})
    else await route.continue()
   })
   await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
   const readError=page.getByRole('alert').filter({hasText:'Could not load invitations. Please try again.'})
   await readError.waitFor()
   failRead=false
   await readError.getByRole('button',{name:'Try again',exact:true}).click()
   await readError.waitFor({state:'hidden'})
   await page.unroute('**/rest/v1/company_invitations?*')
   const row=page.getByText('release-revoke-test@amida.example',{exact:true}).locator('xpath=ancestor::div[contains(@class,"justify-between")][1]')
   await row.waitFor()
   let fail=true
   await page.route('**/rest/v1/company_invitations?*',async route=>{
    if(fail && route.request().method()==='DELETE')await route.fulfill({status:200,contentType:'application/json',body:'null'})
    else await route.continue()
   })
   await row.getByRole('button',{name:'Revoke',exact:true}).click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Revoke',exact:true}).click()
   await page.getByText('Could not revoke invitation',{exact:true}).waitFor()
   assert.equal(sql(`SELECT count(*) FROM company_invitations WHERE id=${lit(id)}`),'1')
   await row.waitFor()
   fail=false
   await row.getByRole('button',{name:'Revoke',exact:true}).click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Revoke',exact:true}).click()
   await row.waitFor({state:'hidden'})
   assert.equal(sql(`SELECT count(*) FROM company_invitations WHERE id=${lit(id)}`),'0')
   await page.unroute('**/rest/v1/company_invitations?*')
   evidence.push({width,invitationReadFailureVisible:true,readRetryRestoresList:true,failedRevokeRetainsInvitation:true,realRevokeDeletesRow:true,noEmailSent:true})
   console.log('PASS',width)


  }
  fs.writeFileSync(`../amida/review/implementation-invite-revoke-live-20261204.json`,JSON.stringify({scope:'Local synthetic invitation inserted without sending email. Empty revoke response followed by real UI revoke, verified in database; fixture cleanup in finally.',cases:evidence},null,2))
 }finally{for(const id of fixtures)sql(`DELETE FROM company_invitations WHERE id=${lit(id)}`);await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
