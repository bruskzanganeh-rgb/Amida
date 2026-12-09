import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'owner'
 assert.ok(['free','pro','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const membership=await client.from('company_members').select('company_id').eq('user_id',account.id).is('removed_at',null).single();assert.ifError(membership.error)
 const company=await client.from('companies').select('company_name').eq('id',membership.data!.company_id).single();assert.ifError(company.error)
 const browser=await chromium.launch({headless:true})
 try{
  const context=await browser.newContext({reducedMotion:"reduce"})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('response',r=>{if(r.url().includes('/api/company/members'))console.log('MEMBERS',r.status())})
  await page.route('**/rest/v1/expenses*',route=>route.fulfill({json:[
   {id:'expense-one',date:'2026-12-01',supplier:'TEST Music shop',amount:100,currency:'SEK',amount_base:null,category:'other',notes:null,user_id:account.id,attachment_url:null,is_private:true,sent_to_accountant_at:null,gig_id:null,gig:null},
   {id:'expense-two',date:'2026-12-02',supplier:'TEST Hotel',amount:30,currency:'EUR',amount_base:null,category:'other',notes:null,user_id:account.id,attachment_url:null,is_private:false,sent_to_accountant_at:null,gig_id:null,gig:null}
  ]}))
  const evidence=[]
  for(const [name,width,height] of [['mobile',390,844],['desktop',1440,1000]] as const){
   await page.setViewportSize({width,height})
   for(const [version,port] of (process.argv.includes('--new-only')?[['new',3102]]:[['today',3103],['new',3102]]) as [string,number][]){
    for(const route of ['expenses']){
     console.log('OPEN',version,name)
     await page.goto(`http://127.0.0.1:${port}/${route}`,{waitUntil:'domcontentloaded',timeout:60000})
     console.log('OPENED',version,name)
     try { await page.getByText('TEST Music shop',{exact:true}).filter({visible:true}).first().waitFor() } catch(error) { console.log('VIEW STATE',page.url(),(await page.locator('body').innerText()).slice(0,2500)); await page.screenshot({path:'../amida/review/implementation-expenses-diagnostic-20261205.png'}); throw error }
     if(version==='new'){
      await page.getByText(/30 EUR.*100 SEK/).first().waitFor()
      const chart=page.getByText(/Expenses per year/).filter({visible:true}).first()
      const list=page.getByText('TEST Music shop',{exact:true}).filter({visible:true}).first()
      if(width===390){
       const cb=await chart.boundingBox(),lb=await list.boundingBox()
       assert.ok(cb&&lb&&lb.y<cb.y,'Mobile list precedes chart')
      }
      await page.getByRole('combobox',{name:'Chart currency'}).filter({visible:true}).click()
      await page.getByRole('option',{name:'EUR',exact:true}).click()
      await page.getByText('Expenses per year · EUR',{exact:true}).filter({visible:true}).waitFor()
      console.log('PASS separate totals and chart currency',name)
     }
     await page.mouse.move(0,0)
     await page.getByText(role==='free'?'Free':role==='pro'?'Pro':'Business',{exact:true}).filter({visible:true}).first().waitFor({timeout:30000})
     await page.locator('header').getByText(company.data!.company_name,{exact:true}).waitFor({timeout:45000})
     await page.screenshot({animations:'disabled',path:`../amida/review/implementation-expenses-accounts-${role}-${version}-${name}-20261205.png`})
     const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth); if(version==='new')assert.equal(overflow,false)
     evidence.push({route,version,width,horizontalOverflow:overflow})
     console.log('CAPTURE',route,version,name,'horizontalOverflow',overflow)
    }
   }
  }
  fs.writeFileSync(`../amida/review/implementation-expenses-accounts-${role}-20261205.json`,JSON.stringify({localOnly:true,sameReadFixtures:true,role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
