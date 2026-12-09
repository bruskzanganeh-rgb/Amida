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
   if(role==='member'){
    const response=await page.request.post('http://127.0.0.1:3102/api/invitations/create',{data:{}})
    assert.equal(response.status(),403)
    const read=await auth.from('company_invitations').select('token').limit(1)
    assert.ok(read.error,'Member cannot read invitation secrets')
    evidence.push({role,createDenied:true,tokenReadDenied:true})
   }else for(const width of [390,1440]){
    await page.setViewportSize({width,height:900})
    await page.goto('http://127.0.0.1:3102/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/invitations/create')&&r.request().method()==='POST')
    await page.getByRole('button',{name:'Create invite',exact:true}).click()
    const response=await pending;assert.equal(response.status(),200)
    const data=await response.json();assert.equal(data.emailSent,false);assert.equal(typeof data.id,'string')
    const token=new URL(data.url).searchParams.get('invite');assert.ok(token)
    const id=sql(`SELECT id FROM company_invitations WHERE token='${token}'`);assert.ok(id);assert.equal(data.id,id)
    const link=page.locator('input[readonly]');await expect(link).toHaveCount(1)
    const row=page.getByText('Open invite (anyone with link)',{exact:true}).locator('xpath=ancestor::div[contains(@class,"justify-between")][1]').last()
    await expect(row).toBeVisible()
    await row.getByRole('button',{name:'Revoke',exact:true}).click()
    await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click()
    assert.equal(sql(`SELECT count(*) FROM company_invitations WHERE id='${id}'`),'1')
    await expect(link).toHaveCount(1)
    await page.route('**/rest/v1/company_invitations**',route=>route.request().method()==='DELETE'?route.fulfill({status:200,contentType:'application/json',body:'null'}):route.continue())
    await row.getByRole('button',{name:'Revoke',exact:true}).click()
    await page.getByRole('alertdialog').getByRole('button',{name:'Revoke',exact:true}).click()
    await expect(page.getByText('Could not revoke invitation',{exact:true})).toBeVisible()
    await expect(link).toHaveCount(1);assert.equal(sql(`SELECT count(*) FROM company_invitations WHERE id='${id}'`),'1')
    await page.unroute('**/rest/v1/company_invitations**')
    await row.getByRole('button',{name:'Revoke',exact:true}).click()
    await page.getByRole('alertdialog').getByRole('button',{name:'Revoke',exact:true}).click()
    await expect(row).toHaveCount(0)
    await expect(link).toHaveCount(0)
    assert.equal(sql(`SELECT count(*) FROM company_invitations WHERE id='${id}'`),'0')
    evidence.push({role,width,uiCreatesLink:true,pendingListRefreshes:true,cancelRetains:true,revokeDeletes:true,confirmedRevokeClearsLink:true,failedRevokeKeepsLink:true,noMailSent:true})
    console.log('PASS invitation UI',width)
   }
  }finally{
   const rows=JSON.parse(sql(`SELECT coalesce(json_agg(id),'[]') FROM company_invitations WHERE invited_by='${account.id}' AND invited_email IS NULL`)) as string[]
   for(const id of rows.filter(id=>!before.includes(id)))sql(`DELETE FROM company_invitations WHERE id='${id}'`)
  }
  fs.writeFileSync(`../amida/review/implementation-invite-flow-${role}-20261204.json`,JSON.stringify({localOnly:true,disposableLocalInvitations:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
