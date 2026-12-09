import fs from 'node:fs'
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
   await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
   await page.getByText('Users belonging to your company',{exact:true}).waitFor()
   const testName=`TEST saved ${role} ${width}`
   if(role==='owner'){
   await page.getByText(account.email,{exact:true}).locator('xpath=ancestor::div[contains(@class,"justify-between")][1]').getByRole('button',{name:'Edit',exact:true}).click()
   await page.getByPlaceholder('First and last name',{exact:true}).fill(testName)
   await page.getByRole('button',{name:'Save',exact:true}).click()
   await page.getByText(testName,{exact:true}).waitFor()
   assert.equal(sql(`SELECT full_name FROM company_members WHERE id=${lit(original.id)}`),testName)
   }else{
    await expect(page.getByRole('button',{name:'Edit',exact:true})).toHaveCount(0)
   }
   const switches=page.getByRole('switch')
   const initialPersonal=await switches.last().getAttribute('aria-checked')
   await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH' && r.url().includes('/company_settings?')),switches.last().click()])
   assert.equal(sql(`SELECT show_only_my_data FROM company_settings WHERE user_id=${lit(account.id)}`),initialPersonal==='true'?'f':'t')
   await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH' && r.url().includes('/company_settings?')),switches.last().click()])
   await page.waitForTimeout(300)
   assert.equal(sql(`SELECT show_only_my_data FROM company_settings WHERE user_id=${lit(account.id)}`),initialPersonal==='true'?'t':'f')
   if(role==='owner'){
   await switches.nth(0).click()
   await page.getByText('Visibility updated',{exact:true}).first().waitFor()
   assert.equal(sql(`SELECT gig_visibility FROM companies WHERE id=${lit(original.company_id)}`),'personal')
   await expect(page.getByRole('switch').first()).toHaveAttribute('aria-checked','false')
   await page.getByRole('switch').first().click()
   await expect(page.getByRole('switch').first()).toHaveAttribute('aria-checked','true')
   await page.getByRole('switch').last().waitFor()
   assert.equal(sql(`SELECT gig_visibility FROM companies WHERE id=${lit(original.company_id)}`),'shared')
   }else{
    await expect(switches).toHaveCount(1)
    assert.equal(sql(`SELECT gig_visibility FROM companies WHERE id=${lit(original.company_id)}`),original.gig_visibility)
   }
   await page.reload({waitUntil:'networkidle'})
   if(role==='owner')await page.getByText(testName,{exact:true}).waitFor()
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-team-write-live-${role}-${width}-20261204.png`})
   evidence.push({width,namePersistedAndReloaded:role==='owner',memberCannotEditNames:role==='member',visibilityPersisted:role==='owner',memberCannotChangeVisibility:role==='member',personalPreferencePersisted:true})
   console.log('PASS',width)


  }
  fs.writeFileSync(`../amida/review/implementation-team-write-live-${role}-20261204.json`,JSON.stringify({scope:`Local test ${role}: real UI mutations verified in local database. Original name, visibility and preference restored in finally. No invitations or member removals.`,cases:evidence},null,2))
 }finally{sql(`UPDATE company_members SET full_name=${original.full_name===null?'NULL':lit(original.full_name)} WHERE id=${lit(original.id)}; UPDATE companies SET gig_visibility=${lit(original.gig_visibility)} WHERE id=${lit(original.company_id)}; UPDATE company_settings SET show_only_my_data=${original.show_only_my_data===null?'NULL':original.show_only_my_data} WHERE user_id=${lit(account.id)}`);await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
