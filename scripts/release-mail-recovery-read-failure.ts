import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chromium, expect } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

const sql = (query: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query], {encoding:'utf8'}).trim()
async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
  assert.equal(config.API_URL,'http://127.0.0.1:58321')
  const accounts = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
  const browser = await chromium.launch({headless:true})
  const evidence = []
  try {
    for (const role of ['free']) {
      const account = accounts[role], clientId = randomUUID(), invoiceId = randomUUID()
      const company = sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`)
      const jar = new Map<string,string>()
      const auth = createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
      assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
      const context = await browser.newContext({reducedMotion:'reduce'})
      await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
      try {
        sql(`INSERT INTO clients(id,name,email,user_id,company_id) VALUES('${clientId}','TEST reminder history','test@amida.example','${account.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoiceId}','${clientId}',998801,'2026-01-01','2026-01-31',100,0,0,100,'SEK','overdue','${account.id}','${company}')`)
        const page = await context.newPage(); page.setDefaultTimeout(15000)
        const pending = new Map<object,string>()
        page.on('request',request=>pending.set(request,new URL(request.url()).pathname))
        page.on('requestfinished',request=>pending.delete(request))
        page.on('requestfailed',request=>{console.log('FAILED REQUEST',new URL(request.url()).pathname,request.failure()?.errorText);pending.delete(request)})
        page.on('pageerror',error=>console.log('PAGE ERROR',error.message))
        page.on('close',()=>console.log('PENDING REQUEST PATHS',[...pending.values()]))
        let sends = 0
        let responseMode = 'unknown'
        let pendingId = ''
        await page.route('**/api/invoices/send-reminder',route=>{
          sends++
          const request=route.request().postDataJSON()
          if(request.resume){
            assert.equal(request.requestId,pendingId)
            return route.fulfill({status:200,json:{success:true,archivePending:false,invoiceUpdatePending:false,reminderHistoryPending:false}})
          }
          assert.match(request.requestId,/^[0-9a-f-]{36}$/)
          pendingId=request.requestId
          return route.fulfill({status:responseMode === 'rate' ? 429 : 500,json:{error:'Previous send check unavailable'}})
        })
        for (const width of [390]) for (const mode of ['lookup','rate']) {
          responseMode = mode
          await page.setViewportSize({width,height:900})
          await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'domcontentloaded',timeout:60000})
          const row = page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:'TEST reminder history'}).filter({has:page.getByTitle('Send reminder',{exact:true})})
          await expect(row).toHaveCount(1,{timeout:20000})
          await row.getByTitle('Send reminder',{exact:true}).click()
          const dialog = page.getByRole('dialog')
          await expect(dialog.locator('#reminder-email')).toHaveValue('test@amida.example')
          const before = sends
          await dialog.getByRole('button',{name:'Send reminder',exact:true}).click()
          await expect(dialog.getByText('A previous send has not been fully confirmed. Check it using the original message and attachments. A new email will not be created.',{exact:true})).toBeVisible()
          await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
          await expect(dialog).toHaveCount(0)
          const warning = page.getByText('Previous send check unavailable',{exact:true})
          await expect(warning).toBeVisible()
          assert.equal(sends,before+1)
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
          await page.screenshot({path:`../amida/review/implementation-mail-ambiguity-${role}-${width}-${mode}-20261205.png`})
          await page.reload({waitUntil:'domcontentloaded'})
          await row.getByTitle('Send reminder',{exact:true}).click()
          await expect(dialog.getByText('A previous send has not been fully confirmed. Check it using the original message and attachments. A new email will not be created.',{exact:true})).toBeVisible()
          await expect(dialog.locator('fieldset')).toBeHidden()
          await page.screenshot({path:`../amida/review/implementation-mail-recovery-${role}-${width}-${mode}-20261205.png`})
          await dialog.getByRole('button',{name:'Check previous send',exact:true}).click()
          await expect(dialog).toHaveCount(0)
          assert.equal(sends,before+2)
          assert.equal(await page.evaluate(invoice=>Object.keys(localStorage).some(key=>key.startsWith('amida-mail:')&&key.endsWith(invoice)),invoiceId),false)
          evidence.push({role,width,mode,warningVisible:true,dialogClosed:true,oneInitialRequest:true,reloadRetainsIdentity:true,explicitRecoveryUsesSameId:true,confirmedRecoveryClearsPending:true,noPageOverflow:true})
          console.log('PASS',role,width,mode)
        }
      } catch(error) {
        const failed=context.pages()[0]
        if(failed){console.log('FAILED PAGE',failed.url());await failed.screenshot({path:'../amida/review/implementation-mail-read-failure-diagnostic-20261205.png'})}
        throw error
      } finally {
        sql(`DELETE FROM invoices WHERE id='${invoiceId}'; DELETE FROM clients WHERE id='${clientId}'`)
        await context.close(); await auth.auth.signOut({scope:'local'})
      }
    }
    fs.writeFileSync('../amida/review/implementation-mail-recovery-read-failure-20261205.json',JSON.stringify({cases:evidence,limits:['Provider-unknown and browser connection-loss responses simulated; no email sent by browser test','Real endpoint/provider capture checked in integration suite']},null,2))
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1})
