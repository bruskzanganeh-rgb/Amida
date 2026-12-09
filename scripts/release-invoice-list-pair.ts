import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { createServerClient } from '@supabase/ssr'
import { chromium, expect } from '@playwright/test'

const review='../amida/review'
const sql=(query:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim()

async function main(){
  const local=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
  assert.equal(local.API_URL,'http://127.0.0.1:58321')
  const {owner}=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
  const jar=new Map<string,string>()
  const db=createServerClient(local.API_URL,local.ANON_KEY,{cookies:{
    getAll:()=>[...jar].map(([name,value])=>({name,value})),
    setAll:items=>items.forEach(c=>jar.set(c.name,c.value)),
  }})
  assert.ifError((await db.auth.signInWithPassword({email:owner.email,password:owner.password})).error)
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${owner.id}' AND role='owner' AND removed_at IS NULL`)
  const client=randomUUID(), invoice=randomUUID()
  const number=Number(sql(`SELECT coalesce(max(invoice_number),0)+1 FROM invoices WHERE company_id='${company}'`))
  const name='Helsinki Chamber Ensemble',recipient=invoice+'@example.invalid'
  const browser=await chromium.launch()
  const cases=[]
  try{
    sql(`BEGIN; INSERT INTO clients(id,user_id,company_id,name,email) VALUES('${client}','${owner.id}','${company}','${name}','${recipient}'); INSERT INTO invoices(id,client_id,user_id,company_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status) VALUES('${invoice}','${client}','${owner.id}','${company}',${number},current_date,current_date+30,2000,25,500,2500,'SEK','draft'); COMMIT;`)
    for(const [label,port] of [['before',3103],['after',3102]] as const){
      const url='http://127.0.0.1:'+port
      const context=await browser.newContext({locale:'en-US',reducedMotion:'reduce'})
      await context.addCookies([...jar].map(([name,value])=>({name,value,url})).concat([{name:'NEXT_LOCALE',value:'en',url}]))
      const page=await context.newPage()
      let sends=0
      await page.route('**/api/invoices/send-email',route=>{sends++;return route.abort()})
      for(const width of [320,390,1440]){
        await page.setViewportSize({width,height:900})
        await page.goto(url+'/finance',{waitUntil:'domcontentloaded',timeout:120000})
        const tabs=page.getByRole('tab')
        await expect(tabs).toHaveCount(5,{timeout:60000})
        const mail=page.getByTitle('Send via email',{exact:true})
        const row=page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:name}).filter({has:mail})
        await expect(row).toHaveCount(1,{timeout:60000})
        await expect(row).toContainText('#'+number)
        await expect(page.locator('header').getByRole('button',{name:'All',exact:true})).toBeVisible({timeout:60000})
        await expect(page.getByText('release-member',{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:60000})
        if (label==='after') {
          const image=page.locator('header img').first()
          await image.evaluate(async el=>{await (el as HTMLImageElement).decode()})
          const fits=await tabs.first().evaluate(el=>{const list=el.closest('[role=tablist]')!;return list.scrollWidth<=list.clientWidth+1})
          assert(fits,'Five invoice tabs should fit without swiping at '+width)
        }
        await page.evaluate(()=>document.fonts.ready)
        const box=await row.boundingBox();assert(box)
        const button=await row.getByTitle('Send via email').boundingBox();assert(button)
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        await page.screenshot({path:`${review}/invoice-list-matched-${label}-${width}.png`,animations:'disabled'})
        await row.getByTitle('Send via email').click()
        const dialog=page.getByRole('dialog')
        await expect(dialog.locator('#email')).toHaveValue(recipient)
        await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
        await expect(dialog).toHaveCount(0)
        cases.push({label,width,number,rowTop:Math.round(box.y),rowHeight:Math.round(box.height),mailHeight:Math.round(button.height),tabs:await tabs.allTextContents(),correctRecipient:true})
        console.log('PASS',label,width,'row top',box.y)
      }
      if (label==='after') {
        await context.addCookies([{name:'NEXT_LOCALE',value:'sv',url}])
        await page.setViewportSize({width:320,height:900})
        await page.reload({waitUntil:'domcontentloaded'})
        const tabs=page.getByRole('tab')
        await expect(tabs.first()).toHaveText('Fakturor',{timeout:60000})
        await expect(tabs).toHaveCount(5)
        const list=tabs.first().locator('..')
        assert(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Swedish finance tabs should fit at 320px')
        const cards=page.locator('.invoice-summary-grid [data-slot=card-content]')
        await expect(cards).toHaveCount(4)
        const positions=await cards.evaluateAll(els=>els.map(el=>el.getBoundingClientRect().bottom))
        assert(Math.abs(positions[0]-positions[1])<=1 && Math.abs(positions[2]-positions[3])<=1)
        console.log('PASS Swedish 320: five tabs fit and amounts align.')
      }
      assert.equal(sends,0);await context.close()
    }
    fs.writeFileSync(review+'/implementation-invoice-list-matched-20261205.json',JSON.stringify({date:new Date().toISOString(),sameLocalInvoice:true,owner:true,noEmailsSent:true,cases},null,2))
  }finally{
    await browser.close()
    sql(`BEGIN; DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'; COMMIT;`)
    await db.auth.signOut({scope:'local'})
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
