import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import {chromium,expect} from '@playwright/test'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const owner=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).owner
 const jar=new Map<string,string>(),auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:owner.email,password:owner.password})).error)
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${owner.id}' AND removed_at IS NULL`)
 const browser=await chromium.launch({headless:true}),cases=[]
 const ownerContext=await browser.newContext();await ownerContext.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 try{for(const width of [390,1440]){
  const email='invite-'+randomUUID()+'@amida.example',password=randomBytes(24).toString('base64url')
  let invitationId='',userId='';const context=await browser.newContext({viewport:{width,height:900}})
  try{
   const response=await ownerContext.request.post('http://127.0.0.1:3102/api/invitations/create',{headers:{origin:'http://127.0.0.1:3102'},data:{}})
   assert.equal(response.status(),200);const data=await response.json();invitationId=data.id;assert.equal(data.emailSent,false)
   assert.equal(new URL(data.url).origin,'http://127.0.0.1:3102')
   const page=await context.newPage();await page.goto(data.url,{waitUntil:'networkidle',timeout:60000})
   await page.locator('#email').fill(email);await page.locator('#password').fill(password);await page.getByRole('checkbox').check()
   await page.getByRole('button',{name:'Create account',exact:true}).click()
   await expect.poll(()=>sql(`SELECT count(*) FROM auth.users WHERE email='${email}'`),{timeout:20000}).toBe('1')
   userId=sql(`SELECT id FROM auth.users WHERE email='${email}'`)
   await expect.poll(()=>sql(`SELECT role FROM company_members WHERE user_id='${userId}' AND company_id='${company}' AND removed_at IS NULL`),{timeout:20000}).toBe('member')
   await expect(page.getByText('Check your email',{exact:true})).toBeVisible({timeout:20000})
   assert.equal(sql(`SELECT email_confirmed_at IS NULL FROM auth.users WHERE id='${userId}'`),'t')
   let messageId=''
   await expect.poll(async()=>{
    const response=await fetch('http://127.0.0.1:58324/api/v1/messages');assert.ok(response.ok)
    const data=await response.json();const message=data.messages.find((m:any)=>m.To?.some((t:any)=>t.Address===email));messageId=message?.ID||'';return !!messageId
   },{timeout:15000}).toBe(true)
   const message=await (await fetch('http://127.0.0.1:58324/api/v1/message/'+messageId)).json()
   const links=[...message.HTML.matchAll(/href="([^"]+)"/g)].map((m:any)=>m[1].replaceAll('&amp;','&'))
   const confirmation=links.find((href:string)=>href.includes('/auth/v1/verify'));assert.ok(confirmation)
   assert.equal(new URL(confirmation).origin,config.API_URL)
   const before=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
   assert.ok((await before.auth.signInWithPassword({email,password})).error,'Unconfirmed account cannot sign in')
   await page.goto(confirmation,{waitUntil:'networkidle',timeout:60000}).catch(error=>{
    // Next navigation may supersede this request; the destination and DB assertions below still must pass.
    if(!String(error.message).includes('net::ERR_ABORTED')) throw new Error('Confirmation navigation failed')
   })
   await expect(page).toHaveURL(/\/dashboard/,{timeout:30000})
   assert.equal(sql(`SELECT email_confirmed_at IS NOT NULL FROM auth.users WHERE id='${userId}'`),'t')

   console.log('Joined team at',new URL(page.url()).pathname,width)
   await page.reload({waitUntil:'networkidle'})
   await expect(page.getByRole('button',{name:/Scan receipt|Skanna kvitto/})).toBeVisible({timeout:30000})
   await expect(page.getByText(/^business$/i)).toBeVisible({timeout:20000})
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/signup-confirmed-${width}-20261205.png`,fullPage:true})
   const denied=await page.request.post('http://127.0.0.1:3102/api/invitations/create',{data:{}});assert.equal(denied.status(),403)
   assert.equal(sql(`SELECT count(*) FROM company_members WHERE user_id='${userId}'`),'1')
   cases.push({width,ownerCreatesOpenLink:true,realConfirmationEmail:true,unconfirmedLoginDenied:true,confirmedByEmailLink:true,newAccountJoinsSameCompanyAsMember:true,singleMembership:true,memberCannotInviteAfterReload:true,landing:new URL(page.url()).pathname})
  }finally{
   await context.close()
   if(!userId)userId=sql(`SELECT id FROM auth.users WHERE email='${email}'`)
   if(invitationId)sql(`DELETE FROM company_invitations WHERE id='${invitationId}'`)
   if(userId){sql(`DELETE FROM company_settings WHERE user_id='${userId}'; DELETE FROM company_members WHERE user_id='${userId}'; DELETE FROM subscriptions WHERE user_id='${userId}'`);assert.ifError((await admin.auth.admin.deleteUser(userId)).error)}
  }
 }}finally{await ownerContext.close();await browser.close();await auth.auth.signOut({scope:'local'})}
 fs.writeFileSync('../amida/review/implementation-signup-confirmation-20261205.json',JSON.stringify({localOnly:true,emailConfirmationEnabledInLocalConfig:true,noInviteEmailSent:true,disposableAccountsRemoved:true,cases},null,2))
}
main().catch(e=>{console.error(String(e.message).replace(/https?:\/\/[^\s]+/g,'[URL redacted]'));process.exitCode=1})
