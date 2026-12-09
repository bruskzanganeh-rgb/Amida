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
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`)
 const base=sql(`SELECT base_currency FROM companies WHERE id='${company}'`);assert.equal(base,'SEK')
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`)
 const id=randomUUID(),supplier='TEST edit '+id.slice(0,8),jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 try{
  sql(`INSERT INTO positions(id,name,sort_order,user_id,company_id) VALUES('${id}','TEST write guard',999,'${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${id}','TEST write guard','TEST write guard',0,'${account.id}','${company}'); INSERT INTO api_keys(id,name,key_hash,key_prefix,scopes,user_id) VALUES('${id}','TEST write guard',repeat('f',64),'TEST only',ARRAY['read:gigs'],'${account.id}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  await page.route('**/rest/v1/*',route=>['POST','PATCH','DELETE'].includes(route.request().method())?route.fulfill({status:200,contentType:'application/json',body:'null'}):route.continue())
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance?tab=positions',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'New role',exact:true}).click();let dialog=page.getByRole('dialog')
   await dialog.locator('#name').fill('TEST unsaved role');await dialog.getByRole('button',{name:'Create',exact:true}).click()
   await expect(page.getByText('Could not create role',{exact:true})).toBeVisible();await expect(dialog.locator('#name')).toHaveValue('TEST unsaved role');await expect(dialog.getByRole('button',{name:'Create',exact:true})).toBeEnabled()
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   const row=page.getByRole('row').filter({hasText:'TEST write guard'})
   await row.getByRole('button',{name:'Edit',exact:true}).click();await dialog.locator('#edit-name').fill('TEST unsaved edit');await dialog.getByRole('button',{name:'Save',exact:true}).click()
   await expect(page.getByText('Could not update role',{exact:true})).toBeVisible();await expect(dialog.locator('#edit-name')).toHaveValue('TEST unsaved edit');await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await row.getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();await expect(page.getByText('Could not delete role',{exact:true})).toBeVisible();await expect(row).toBeVisible()
   await page.goto('http://127.0.0.1:3102/finance?tab=gig-types',{waitUntil:'networkidle'})
   await page.getByRole('row').filter({hasText:'TEST write guard'}).getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();await expect(page.getByText('Could not delete event type',{exact:true})).toBeVisible()
   await page.goto('http://127.0.0.1:3102/settings?tab=api',{waitUntil:'networkidle'})
   await page.getByRole('button',{name:'New Key',exact:true}).click();dialog=page.getByRole('dialog');await dialog.locator('#key-name').fill('TEST unsaved key');await dialog.getByRole('checkbox',{name:'Read Gigs',exact:true}).check();await dialog.getByRole('button',{name:'Create Key',exact:true}).click()
   await expect(page.getByText('Failed to create API key',{exact:true})).toBeVisible();await expect(dialog.locator('#key-name')).toHaveValue('TEST unsaved key');await expect(page.getByRole('heading',{name:'API Key Created',exact:true})).toHaveCount(0);await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await page.getByText('TEST write guard',{exact:true}).locator('xpath=ancestor::div[contains(@class,"border")][1]').getByRole('button',{name:'Delete API key',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();await expect(page.getByText('Failed to delete API key',{exact:true})).toBeVisible();await expect(page.getByText('TEST write guard',{exact:true})).toBeVisible()
   evidence.push({role,width,roleCreateEditDeleteNullRejected:true,typeDeleteNullRejected:true,apiKeyCreateDeleteNullRejected:true,inputsRetained:true,noUnconfirmedKeyShown:true})
   console.log('PASS settings mutations',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-settings-mutations-${role}-20261204.json`,JSON.stringify({localOnly:true,nullWritesIntercepted:true,limits:['Real create/edit/delete and role ordering require separate checks'],cases:evidence},null,2))
 }finally{sql(`DELETE FROM api_keys WHERE id='${id}'; DELETE FROM positions WHERE id='${id}'; DELETE FROM gig_types WHERE id='${id}'`);await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
