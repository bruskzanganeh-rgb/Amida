import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
import {getRateServer} from '../lib/currency/exchange'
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
  sql(`INSERT INTO expenses(id,supplier,date,amount,amount_base,currency,category,user_id,company_id) VALUES('${id}','${supplier}','2026-01-02',30,123,'EUR','other','${account.id}','${company}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   sql(`UPDATE expenses SET amount=30,amount_base=123,notes=NULL WHERE id='${id}'`)
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/expenses',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.getByRole('button').filter({has:page.getByText(companyName,{exact:true})})).toBeVisible({timeout:60000})
   const open=async()=>{await page.getByText(supplier,{exact:true}).filter({visible:true}).click();await expect(page.getByRole('dialog')).toHaveCSS('opacity','1')}
   const save=async()=>{const result=page.waitForResponse(r=>r.url().endsWith('/api/expenses/'+id)&&r.request().method()==='PATCH');await page.getByRole('dialog').getByRole('button',{name:'Save',exact:true}).click();const res=await result;assert.equal(res.status(),200,await res.text());await expect(page.getByRole('dialog')).toHaveCount(0)}
   await open();await page.locator('#notes').fill('TEST preserve historical conversion');await save()
   assert.equal(Number(sql(`SELECT amount_base FROM expenses WHERE id='${id}'`)),123)
   await open();await expect(page.locator('#notes')).toHaveValue('TEST preserve historical conversion');await page.locator('#amount').fill('40');await save()
   const rate=await getRateServer('EUR','SEK','2026-01-02'),expected=Math.round(40*rate*100)/100
   assert.equal(Number(sql(`SELECT amount_base FROM expenses WHERE id='${id}'`)),expected)
   await open();await expect(page.locator('#amount')).toHaveValue('40');await expect(page.locator('#notes')).toHaveValue('TEST preserve historical conversion')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await expect(page.getByText('Expense updated',{exact:true})).toHaveCount(0)
   if(width===390){for(const selector of ['#date','#supplier','#amount','#notes']){const field=page.locator(selector);assert.ok((await field.boundingBox())!.height>=44);await expect(field).toHaveCSS('font-size','16px')}assert.ok((await page.getByRole('dialog').getByRole('button',{name:'Save',exact:true}).boundingBox())!.height>=44)}
   await page.screenshot({path:`../amida/review/implementation-expense-edit-${role}-${width}-20261204.png`})
   await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click()
   evidence.push({role,width,notePreservesHistoricalBase:123,amountChangeRecomputedTo:expected,realProviderRate:rate,reopenedValuesPersist:true,noPageOverflow:true});console.log('PASS expense edit',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-expense-edit-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence},null,2))
 }finally{sql(`DELETE FROM expenses WHERE id='${id}'`);await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
