import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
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
   await page.getByRole('button',{name:'Create invite',exact:true}).waitFor()
   for(const nextRole of ['member','owner']){
    await page.getByRole('button',{name:/Release business.*Business/i}).click()
    await page.getByRole('menuitem',{name:'Log out',exact:true}).click()
    await page.waitForURL('**/login',{waitUntil:'domcontentloaded',timeout:60000})
    const nextAccount=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[nextRole]
    await page.locator('#email').fill(nextAccount.email)
    await page.locator('#password').fill(nextAccount.password)
    await page.locator('button[type="submit"]').click()
    await page.waitForURL('**/dashboard',{timeout:60000})
    await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
    await page.getByText('Users belonging to your company',{exact:true}).waitFor()
    if(nextRole==='owner')await page.getByRole('button',{name:'Create invite',exact:true}).waitFor()
    else assert.equal(await page.getByRole('button',{name:'Create invite',exact:true}).count(),0)
    assert.equal(await page.getByText('Business plan required',{exact:true}).count(),0)
    await page.screenshot({animations:'disabled',path:`../amida/review/implementation-account-switch-${nextRole}-${width}-20261204.png`})
    evidence.push({role:nextRole,width,uiLoginLogout:true,correctOwnerActions:true,noFalseUpgradePrompt:true})
    console.log('PASS',nextRole,width)
   }


  }
  fs.writeFileSync(`../amida/review/implementation-account-switch-20261204.json`,JSON.stringify({scope:'Local UI logout/login owner to member and back in same browser context. Team permission controls checked. Navigation remounts pages; hook tests cover late in-flight reads. No invitations or company mutations.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
