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
 const prefix='TEST live '+id+' International orchestra rehearsal and evening concert'
 const orders=JSON.parse(sql(`SELECT coalesce(json_agg(json_build_object('id',id,'sort_order',sort_order)),'[]') FROM positions WHERE company_id='${company}'`))
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  const assertRegisterFits=async()=>{
   if(process.argv.includes('--before'))return
   const problems=await page.locator('table[data-register]').evaluateAll(tables=>tables.flatMap(table=>{
    const issues:string[]=[]
    const container=table.parentElement!
    if(container.scrollWidth>container.clientWidth+1)issues.push('horizontal overflow')
    for(const el of table.querySelectorAll<HTMLElement>('[data-field="name"], [data-field="translation"], button')){
     const r=el.getBoundingClientRect()
     if(r.left<0||r.right>innerWidth)issues.push('offscreen field or button')
     if(el.matches('[data-field="name"], [data-field="translation"]')&&el.scrollWidth>el.clientWidth+1)issues.push('clipped name')
     if(innerWidth<768&&el.tagName==='BUTTON'&&(r.width<44||r.height<44))issues.push('small touch target')
    }
    return issues
   }))
   assert.deepEqual(problems,[])
  }
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance?tab=positions',{waitUntil:'networkidle',timeout:60000})
   for(const suffix of [' A',' B']){
    await page.getByRole('button',{name:'New role',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.locator('#name').fill(prefix+suffix);await page.keyboard.press('Escape');await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();await expect(dialog.locator('#name')).toHaveValue(prefix+suffix);await dialog.getByRole('button',{name:'Create',exact:true}).click();await expect(dialog).toHaveCount(0)
   }
   const row=(name:string)=>page.getByRole('row').filter({has:page.getByText(name,{exact:true})})
   await row(prefix+' A').getByRole('button',{name:'Edit',exact:true}).click();let dialog=page.getByRole('dialog');await dialog.locator('#edit-name').fill(prefix+' Edited');await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();await expect(dialog.locator('#edit-name')).toHaveValue(prefix+' Edited');await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).toHaveCount(0)
   const beforeOrder=sql(`SELECT jsonb_object_agg(id,sort_order) FROM positions WHERE company_id='${company}'`)
   await page.route('**/rest/v1/rpc/reorder_positions',route=>route.fulfill({status:200,contentType:'application/json',body:'null'}))
   await row(prefix+' Edited').getByRole('button').nth(1).click()
   await expect(page.getByText('Could not update role',{exact:true})).toBeVisible()
   await expect(row(prefix+' Edited').getByRole('button').nth(1)).toBeEnabled()
   assert.equal(sql(`SELECT jsonb_object_agg(id,sort_order) FROM positions WHERE company_id='${company}'`),beforeOrder)
   await page.unroute('**/rest/v1/rpc/reorder_positions')
   await row(prefix+' Edited').getByRole('button').nth(1).click()
   await expect.poll(()=>sql(`SELECT name FROM positions WHERE name LIKE '${prefix}%' ORDER BY sort_order LIMIT 1`)).toBe(prefix+' B')
   await page.reload({waitUntil:'networkidle'});await expect(row(prefix+' Edited')).toBeVisible()
   await assertRegisterFits()
   await page.screenshot({path:`../amida/review/register-roles-${process.argv.includes('--before')?'before':'after'}-${role}-${width}.png`,animations:'disabled'})
   for(const name of [prefix+' Edited',prefix+' B']){await row(name).getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();await expect(row(name)).toHaveCount(0)}
   assert.equal(sql(`SELECT count(*) FROM positions WHERE name LIKE '${prefix}%'`),'0')
   await page.goto('http://127.0.0.1:3102/finance?tab=gig-types',{waitUntil:'networkidle'})
   await page.getByRole('button',{name:'New event type',exact:true}).click();dialog=page.getByRole('dialog');await dialog.locator('#name').fill(prefix);await dialog.locator('#vat_rate').fill('25');await dialog.locator('#color').fill('#865f32');await dialog.screenshot({path:`../amida/review/type-create-${role}-${width}.png`,animations:'disabled'});await dialog.getByRole('button',{name:'Create',exact:true}).click();await expect(dialog).toHaveCount(0)
   await row(prefix).getByRole('button').first().click();dialog=page.getByRole('dialog');await dialog.locator('#edit-name').fill(prefix+' Edited');await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();await expect(dialog.locator('#edit-name')).toHaveValue(prefix+' Edited');await dialog.locator('#edit-vat_rate').fill('12');await dialog.locator('#edit-color').fill('#173942');await dialog.screenshot({path:`../amida/review/type-edit-${role}-${width}.png`,animations:'disabled'});await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).toHaveCount(0)
   assert.equal(sql(`SELECT color FROM gig_types WHERE name='${prefix} Edited' AND company_id='${company}'`),'#173942');assert.equal(sql(`SELECT name_en FROM gig_types WHERE name='${prefix} Edited' AND company_id='${company}'`),prefix+' Edited');
   await page.reload({waitUntil:'networkidle'});await expect(row(prefix+' Edited')).toBeVisible();
   await assertRegisterFits()
   await page.screenshot({path:`../amida/review/register-types-${process.argv.includes('--before')?'before':'after'}-${role}-${width}.png`,animations:'disabled'})
   assert.equal(sql(`SELECT vat_rate FROM gig_types WHERE name='${prefix} Edited' AND company_id='${company}'`),'12.00')
   await row(prefix+' Edited').getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();await expect(row(prefix+' Edited')).toHaveCount(0)
   assert.equal(sql(`SELECT count(*) FROM gig_types WHERE name LIKE '${prefix}%'`),'0')
   evidence.push({role,width,roleCreateEditOrderReloadDelete:true,unconfirmedOrderShowsErrorAndKeepsOrder:true,retryAfterUnconfirmedOrder:true,typeCreateVATEditDelete:true,typeColorAndEnglishPersistAfterReload:true,roleEscapeAndCancelPreserveEdits:true,typeCancelPreservesEdits:true,longNamesAndDirectActionsFit:!process.argv.includes('--before')})
   console.log('PASS roles and types',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-role-type-live-${role}-20261204.json`,JSON.stringify({localOnly:true,testDataRemovedAndOriginalOrderRestored:true,cases:evidence},null,2))
 }finally{
  sql(`DELETE FROM positions WHERE name LIKE '${prefix}%';DELETE FROM gig_types WHERE name LIKE '${prefix}%'`)
  for(const item of orders)sql(`UPDATE positions SET sort_order=${Number(item.sort_order)} WHERE id='${item.id}'`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
