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
    for (const role of ['free','pro','owner','member']) {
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
        let attempts:string[]=[]
        const error='Storage limit reached. No email was sent. Free up storage or upgrade your plan.'
        await page.route('**/api/invoices/send-*',route=>{
          attempts.push(route.request().postDataJSON().requestId)
          return route.fulfill({status:403,json:{success:false,notStarted:true,error,requestId:attempts.at(-1)}})
        })
        for (const width of [390,1440]) for (const kind of (process.argv.includes('--reminders-only')?['reminder']:['invoice','reminder'])) {
          attempts=[]
          sql(`UPDATE invoices SET status='${kind==='invoice'?'draft':'overdue'}' WHERE id='${invoiceId}'`)
          await page.setViewportSize({width,height:900})
          await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
          const title=kind==='invoice'?'Send via email':'Send reminder'
          const row = page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:'TEST reminder history'}).filter({has:page.getByTitle(title,{exact:true})})
          await expect(row).toHaveCount(1)
          await row.getByTitle(title,{exact:true}).click()
          const dialog = page.getByRole('dialog')
          const prefix=kind==='invoice'?'':'reminder-'
          await expect(dialog.locator('#'+prefix+'email')).toHaveValue('test@amida.example')
          await dialog.locator('#'+prefix+'message').fill('Keep my edited message after the storage error.')
          const send=dialog.getByRole('button',{name:kind==='invoice'?'Send invoice':'Send reminder',exact:true})
          if(width<640 && process.argv.includes('--reminders-only')) {
            for(const control of [dialog.locator('#reminder-email'),dialog.locator('#reminder-subject'),send,dialog.getByRole('button',{name:'Cancel',exact:true})]) assert.ok((await control.boundingBox())!.height>=44,'Mobile touch target below 44px')
            assert.equal(await dialog.locator('#reminder-email').evaluate(el=>getComputedStyle(el).fontSize),'16px')
          }
          await send.click()
          await expect(page.getByText(error,{exact:true})).toBeVisible()
          await expect(dialog).toBeVisible()
          await expect(dialog.locator('#'+prefix+'message')).toHaveValue('Keep my edited message after the storage error.')
          await expect(send).toBeEnabled()
          assert.equal(attempts.length,1)
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
          await page.screenshot({path:`../amida/review/implementation-mail-storage-${role}-${width}-${kind}-20261205.png`})
          await send.click()
          await expect.poll(()=>attempts.length).toBe(2)
          assert.notEqual(attempts[0],attempts[1],'A definitely rejected operation must not trap future retries')
          await expect(send).toBeEnabled()
          await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
          evidence.push({role,width,kind,messagePreserved:true,dialogRemainsOpen:true,retryNewIdentity:true,noPageOverflow:true})
          console.log('PASS',role,width,kind)
        }
      } finally {
        sql(`DELETE FROM invoices WHERE id='${invoiceId}'; DELETE FROM clients WHERE id='${clientId}'`)
        await context.close(); await auth.auth.signOut({scope:'local'})
      }
    }
    fs.writeFileSync(process.argv.includes('--reminders-only')?'../amida/review/implementation-mail-storage-reminder-touch-20261205.json':'../amida/review/implementation-mail-storage-browser-20261205.json',JSON.stringify({cases:evidence,limits:['Storage quota rejection simulated in UI; no provider call or real email','Real endpoint/provider capture checked in integration suite']},null,2))
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1})
