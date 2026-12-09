import fs from 'node:fs'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:30000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const bundle=await build({stdin:{contents:`import {createBrowserClient} from '@supabase/ssr';window.releaseAuth=(url,key)=>createBrowserClient(url,key,{isSingleton:false});`,resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',format:'iife'})
 const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const width of [390,1440])for(const path of ['/gigs','/finance']){
  const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword(accounts.free)).error)
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  try{
   const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/rest/v1/**',async route=>{
    const u=new URL(route.request().url()),select=u.searchParams.get('select')||''
    const gig=u.pathname.endsWith('/gigs')&&select.includes('gig_dates')&&select.includes('*')
    const invoice=u.pathname.endsWith('/invoices')&&select.includes('*')&&select.includes('client:')
    if(route.request().method()!=='GET'||(!gig&&!invoice))return route.continue()
    const token=route.request().headers().authorization?.split(' ')[1];assert.ok(token)
    const user=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub
    const name=user===accounts.free.id?'FREE CACHE PROBE':user===accounts.owner.id?'OWNER CACHE PROBE':'UNEXPECTED ACCOUNT'
    const row=gig?{id:'00000000-0000-4000-8000-000000000001',date:'2099-12-01',start_date:'2099-12-01',end_date:'2099-12-01',total_days:1,venue:'TEST venue',project_name:name,status:'accepted',user_id:user,client:null,gig_type:{name:'Concert',vat_rate:0,color:null},position:null,gig_dates:[],fee:100,fee_base:100,currency:'SEK'}:{id:'00000000-0000-4000-8000-000000000002',user_id:user,invoice_number:999,status:'draft',invoice_date:'2026-12-04',due_date:'2026-12-31',total:100,subtotal:100,vat_amount:0,currency:'SEK',client:{id:'00000000-0000-4000-8000-000000000003',name,email:null,invoice_language:'en'}}
    await route.fulfill({json:[row]})
   })
   await page.goto('http://127.0.0.1:3102'+path,{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByText('FREE CACHE PROBE',{exact:true}).filter({visible:true}).first()).toBeVisible()
   await page.addScriptTag({content:bundle.outputFiles[0].text})
   await page.evaluate(()=>{(window as any).releaseDocumentNonce='same-document'})
   const result=await page.evaluate(async({url,key,email,password})=>{
    const client=(window as any).releaseAuth(url,key)
    const {error}=await client.auth.signInWithPassword({email,password})
    return {ok:!error}
   },{url:config.API_URL,key:config.ANON_KEY,email:accounts.owner.email,password:accounts.owner.password})
   assert.equal(result.ok,true)
   await expect(page.getByText('OWNER CACHE PROBE',{exact:true}).filter({visible:true}).first()).toBeVisible()
   await expect(page.getByText('FREE CACHE PROBE',{exact:true})).toHaveCount(0)
   assert.equal(await page.evaluate(()=>(window as any).releaseDocumentNonce),'same-document')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.deepEqual(errors,[])
   await page.screenshot({path:`../amida/review/account-cache-${path.slice(1)}-${width}.png`,fullPage:true})
   cases.push({path,width,realLocalAuthSwitch:true,controlledListResponses:true,previousAccountRowsRemoved:true,newAccountRowsVisible:true,sameDocument:true,noOverflow:true,noPageErrors:true})
   console.log('PASS account cache',path,width)
  }finally{await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-account-cache-browser-20261204.json',JSON.stringify({localOnly:true,noDataWrites:true,cases,limitations:['List responses controlled to distinguish accounts; not a database authorization test.','Late responses and form reset covered by unit test separately.']},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
