import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

async function verify() {
  const local = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
  assert.equal(local.API_URL, 'http://127.0.0.1:58321')
  const {member} = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
  const jar = new Map<string,string>()
  const db = createServerClient(local.API_URL,local.ANON_KEY,{cookies:{
    getAll:()=>[...jar].map(([name,value])=>({name,value})),
    setAll:items=>items.forEach(c=>jar.set(c.name,c.value)),
  }})
  assert.ifError((await db.auth.signInWithPassword({email:member.email,password:member.password})).error)
  const browser=await chromium.launch()
  try {
    const url='http://127.0.0.1:3102'
    const context=await browser.newContext({locale:'en-US',viewport:{width:768,height:900}})
    await context.addCookies([...jar].map(([name,value])=>({name,value,url})).concat([{name:'NEXT_LOCALE',value:'en',url}]))
    const page=await context.newPage()
    await page.goto(url+'/dashboard',{waitUntil:'domcontentloaded',timeout:120000})
    const nav=page.locator('header nav')
    await expect(nav.getByRole('link',{name:'Home',exact:true})).toHaveAttribute('aria-current','page')
    const accountMenu=page.getByRole('button',{name:/^Account menu,/})
    for (const width of [320,390,1440]) {
      await page.setViewportSize({width,height:900})
      const symbol=accountMenu.locator('.account-menu-symbol')
      await expect(symbol).toHaveCount(1)
      if (width<375) await expect(symbol).toBeVisible()
      else await expect(symbol).toBeHidden()
    }
    for (const width of [768,1024]) {
      await page.setViewportSize({width,height:900})
      const names=await nav.getByRole('link').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label')))
      assert.deepEqual(names,['Home','Events','Calendar','Invoices','Expenses','Documents'])
      const link=nav.getByRole('link',{name:'Calendar',exact:true})
      await link.focus()
      assert(await link.evaluate(el=>document.activeElement===el))
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    await nav.getByRole('link',{name:'Calendar',exact:true}).press('Enter')
    await page.waitForURL('**/calendar',{timeout:30000})
    await expect(nav.getByRole('link',{name:'Calendar',exact:true})).toHaveAttribute('aria-current','page')
    console.log('PASS: six named destinations at 768 and 1024, keyboard navigation to Calendar, correct active-page announcement.')
  } finally {await browser.close();await db.auth.signOut({scope:'local'})}
}
verify().catch(error=>{console.error(error.message);process.exitCode=1})
