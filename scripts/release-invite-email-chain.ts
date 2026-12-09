import {createServer} from 'node:http'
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
 const captures:any[]=[]
 const server=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=JSON.parse(Buffer.concat(chunks).toString());if(req.url!=='/emails'||body.to?.some((v:string)=>!v.endsWith('@amida.example'))){res.writeHead(400);res.end();return};captures.push(body);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:randomUUID()}))})
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(58400,'127.0.0.1',resolve)})
 const browser=await chromium.launch({headless:true}),cases=[]
 const ownerContext=await browser.newContext();await ownerContext.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 try{for(const width of [390,1440]){
  const email='invite-'+randomUUID()+'@amida.example',password=randomBytes(24).toString('base64url')
  let invitationId='',userId='';const context=await browser.newContext({viewport:{width,height:900}})
  try{
   const response=await ownerContext.request.post('http://127.0.0.1:3102/api/invitations/create',{headers:{origin:'https://untrusted.example'},data:{email}})
   assert.equal(response.status(),200);const data=await response.json();invitationId=data.id;assert.equal(data.emailSent,true)
   const message=captures.find(m=>m.to.includes(email));assert.ok(message);assert.ok(message.html.includes(data.url));assert.ok(!message.html.includes("untrusted.example"))
   assert.equal(new URL(data.url).origin,'http://127.0.0.1:3102')
   const page=await context.newPage();const href=message.html.match(/href="([^"]+)"/)[1].replaceAll('&amp;','&');assert.equal(href,data.url);await page.goto(href,{waitUntil:'networkidle',timeout:60000})
   await page.locator('#email').fill(email);await page.locator('#password').fill(password);await page.getByRole('checkbox').check()
   await page.getByRole('button',{name:'Create account',exact:true}).click()
   await expect.poll(()=>sql(`SELECT count(*) FROM auth.users WHERE email='${email}'`),{timeout:20000}).toBe('1')
   userId=sql(`SELECT id FROM auth.users WHERE email='${email}'`)
   await expect.poll(()=>sql(`SELECT role FROM company_members WHERE user_id='${userId}' AND company_id='${company}' AND removed_at IS NULL`),{timeout:20000}).toBe('member')
   await expect(page).toHaveURL(/\/(dashboard|setup-member)/,{timeout:30000})
   console.log('Joined team at',new URL(page.url()).pathname,width)
   await page.reload({waitUntil:'networkidle'})
   await expect(page.getByRole('button',{name:/Scan receipt|Skanna kvitto/})).toBeVisible({timeout:30000})
   await expect(page.getByText(/^business$/i)).toBeVisible({timeout:20000})
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/invite-email-accepted-${width}-20261205.png`,fullPage:true})
   const denied=await page.request.post('http://127.0.0.1:3102/api/invitations/create',{data:{}});assert.equal(denied.status(),403)
   assert.equal(sql(`SELECT count(*) FROM company_members WHERE user_id='${userId}'`),'1')
   cases.push({width,ownerCreatesAddressedInvitation:true,realLocalEmailTransport:true,acceptsLinkFromCapturedEmail:true,newAccountJoinsSameCompanyAsMember:true,singleMembership:true,memberCannotInviteAfterReload:true,landing:new URL(page.url()).pathname})
  }finally{
   await context.close()
   if(!userId)userId=sql(`SELECT id FROM auth.users WHERE email='${email}'`)
   if(invitationId)sql(`DELETE FROM company_invitations WHERE id='${invitationId}'`)
   if(userId){sql(`DELETE FROM company_settings WHERE user_id='${userId}'; DELETE FROM company_members WHERE user_id='${userId}'; DELETE FROM subscriptions WHERE user_id='${userId}'`);assert.ifError((await admin.auth.admin.deleteUser(userId)).error)}
  }
 }}finally{await ownerContext.close();await browser.close();await auth.auth.signOut({scope:'local'});await new Promise<void>(resolve=>server.close(()=>resolve()))}
 fs.writeFileSync('../amida/review/implementation-invite-email-chain-20261205.json',JSON.stringify({localOnly:true,emailConfirmationDisabledInLocalConfig:true,localEmailCaptureOnly:true,disposableAccountsRemoved:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
