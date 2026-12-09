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
  await page.route('**/rest/v1/company_documents*',route=>route.fulfill({json:[
   {id:'test-one',file_name:'Concert agreement — Stockholm Arts December 2026.pdf',file_path:'test-one.pdf',file_size:204800,document_date:'2026-12-01',category:'contract',description:'Signed agreement for the winter concert series.'},
   {id:'test-two',file_name:'November bank statement.pdf',file_path:'test-two.pdf',file_size:102400,document_date:'2026-11-30',category:'bank_statement',description:'Monthly statement.'}
  ]}))
  const evidence=[]
  for(const [name,width,height] of [['mobile',390,844],['desktop',1440,1000]] as const){
   await page.setViewportSize({width,height})
   for(const [version,port] of [['new',3102]] as const){
    for(const route of ['documents']){
     await page.goto(`http://127.0.0.1:${port}/${route}`,{waitUntil:'domcontentloaded',timeout:60000})
     await page.getByText('Concert agreement — Stockholm Arts December 2026.pdf',{exact:true}).filter({visible:true}).first().waitFor({state:'visible'})
     if(version==='new' && width===390){
      const nav=page.locator('nav').filter({has:page.getByRole('link',{name:'Documents',exact:true})}).filter({visible:true}).last()
      await nav.waitFor()
      const bounds=await nav.boundingBox()
      assert.ok(bounds && bounds.y>=0 && bounds.y+bounds.height<=height+1,`Mobile nav outside screen: ${JSON.stringify(bounds)}`)
     }
     await page.getByText(role==='free'?'Free':role==='pro'?'Pro':'Business',{exact:true}).filter({visible:true}).first().waitFor({timeout:30000})
     await page.locator('header').getByText(company.data!.company_name,{exact:true}).waitFor({timeout:45000})
     await page.screenshot({animations:'disabled',path:`../amida/review/implementation-${route}-accounts-${role}-${version}-${name}-20261205.png`})
     if(version==='new'){
      const downloads=page.getByRole('button',{name:'Download',exact:true}).filter({visible:true})
      assert.equal(await downloads.count(),2)
      await page.getByPlaceholder('Search...').fill('November')
      await page.getByText('Concert agreement — Stockholm Arts December 2026.pdf',{exact:true}).filter({visible:true}).waitFor({state:'hidden'})
      assert.equal(await downloads.count(),1)
      await page.getByRole('button',{name:'Delete',exact:true}).filter({visible:true}).click()
      await page.getByRole('alertdialog').waitFor()
      await page.getByRole('button',{name:'Cancel',exact:true}).click()
      await page.getByRole('alertdialog').waitFor({state:'hidden'})
      await page.getByPlaceholder('Search...').fill('')
      console.log('PASS search and delete cancellation',name)
     }
     const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth); if(version==='new')assert.equal(overflow,false)
     evidence.push({route,version,width,horizontalOverflow:overflow})
     console.log('CAPTURE',route,version,name,'horizontalOverflow',overflow)
    }
   }
  }
  fs.writeFileSync(`../amida/review/implementation-documents-accounts-${role}-20261205.json`,JSON.stringify({localOnly:true,sameReadFixtures:true,role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
