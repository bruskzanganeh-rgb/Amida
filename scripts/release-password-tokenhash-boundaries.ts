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
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${accounts.owner.id}' AND removed_at IS NULL`)
 const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const mode of ['same-browser','expired']){for(const width of [390,1440]){
  const email='password-'+randomUUID()+'@amida.example',oldPassword=randomBytes(24).toString('base64url'),newPassword=randomBytes(24).toString('base64url')
  const created=await admin.auth.admin.createUser({email,password:oldPassword,email_confirm:true});assert.ifError(created.error);const id=created.data.user!.id
  const jar=new Map<string,string>(),auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  let context:any, otherContext:any
  try{
   sql(`INSERT INTO company_members(company_id,user_id,role,full_name) VALUES('${company}','${id}','member','TEST password'); INSERT INTO company_settings SELECT (jsonb_populate_record(NULL::company_settings,to_jsonb(s)||jsonb_build_object('id','${randomUUID()}','user_id','${id}','calendar_token','${randomUUID()}'))).* FROM company_settings s WHERE user_id='${accounts.member.id}' LIMIT 1`)

   context=await browser.newContext({viewport:{width,height:900}});
   const page=await context.newPage();await page.goto('http://127.0.0.1:3102/forgot-password',{waitUntil:'networkidle',timeout:60000})
   await page.locator('#email').fill(email)
   await page.getByRole('button',{name:'Send reset link',exact:true}).click()
   await expect(page.getByText('Check your email',{exact:true})).toBeVisible()
   let messageId=''
   await expect.poll(async()=>{
    const response=await fetch('http://127.0.0.1:58324/api/v1/messages');assert.ok(response.ok)
    const data=await response.json();const message=data.messages.find((m:any)=>m.To?.some((t:any)=>t.Address===email));messageId=message?.ID||'';return !!messageId
   },{timeout:15000}).toBe(true)
   const message=await (await fetch('http://127.0.0.1:58324/api/v1/message/'+messageId)).json()
   const links=[...message.HTML.matchAll(/href="([^"]+)"/g)].map((m:any)=>m[1].replaceAll('&amp;','&'))
   const link=links.find((href:string)=>href.includes('/auth/confirm?token_hash='))
   assert.ok(link,'Local recovery verification link exists')
   assert.equal(new URL(link).origin,'http://127.0.0.1:3102')
   if(mode==='expired') {
    // Age only this disposable user's real recovery request beyond the configured 3600s TTL.
    sql(`UPDATE auth.users SET recovery_sent_at=now()-interval '2 hours' WHERE id='${id}'`)
    otherContext=await browser.newContext({viewport:{width,height:900}})
    const expiredPage=await otherContext.newPage()
    await expiredPage.goto(link,{waitUntil:'networkidle',timeout:60000})
    await expect(expiredPage).toHaveURL(/\/login\?error=auth/)
    await expect(expiredPage.getByRole('alert').filter({hasText:'This link could not be verified'})).toBeVisible()
    await expect(expiredPage.getByRole('link',{name:'Request a new password reset link'})).toHaveAttribute('href','/forgot-password')
    const check=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
    const login=await check.auth.signInWithPassword({email,password:oldPassword});assert.ifError(login.error);assert.equal(login.data.user?.id,id)
    await check.auth.signOut({scope:'local'})
    assert.ok((await check.auth.signInWithPassword({email,password:newPassword})).error)
    await expiredPage.screenshot({path:`../amida/review/password-expired-${width}-20261205.png`,fullPage:true})
    cases.push({mode,width,realLocalEmail:true,requestTimestampAgedForExpiry:true,expiredLinkDenied:true,originalPasswordUnchanged:true,retryLinkVisible:true})
    console.log('PASS expired recovery link',width)
    continue
   }
   const recoveryPage=page
   await recoveryPage.goto(link,{waitUntil:'networkidle',timeout:60000})
   await expect(recoveryPage).toHaveURL(/\/reset-password/)
   await recoveryPage.locator('#password').fill(newPassword);await recoveryPage.locator('#confirmPassword').fill(newPassword)
   for (const selector of ['#password','#confirmPassword','button[type=submit]']) {
    const box=await recoveryPage.locator(selector).boundingBox();assert.ok(box && box.height>=44,`Minimum touch height ${selector}: ${box?.height}`)
   }
   await expect(recoveryPage.locator('header')).toHaveCount(0)
   await recoveryPage.screenshot({path:`../amida/review/password-same-browser-${width}-20261205.png`,fullPage:true})
   await recoveryPage.getByRole('button',{name:'Update password',exact:true}).click()
   await expect(recoveryPage).toHaveURL(/\/dashboard/,{timeout:20000})
   assert.equal(await recoveryPage.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
   const check=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
   assert.ok((await check.auth.signInWithPassword({email,password:oldPassword})).error,'Old password denied')
   const login=await check.auth.signInWithPassword({email,password:newPassword});assert.ifError(login.error);assert.equal(login.data.user?.id,id)
   await check.auth.signOut({scope:'local'})
   const reuse=await context.newPage();await reuse.goto(link,{waitUntil:'networkidle'})
   await expect(reuse).toHaveURL(/\/login\?error=auth/)
   await expect(reuse.getByRole('alert').filter({hasText:'This link could not be verified'})).toBeVisible()
   cases.push({mode,openedInSameBrowser:true,reusedLinkDenied:true,width,realLocalRecoveryEmail:true,callbackReachesPasswordForm:true,oldPasswordDenied:true,newPasswordAuthenticatesSameUser:true,noHorizontalOverflow:true})
   console.log('PASS same-browser token hash password recovery',width)
  }finally{
   await otherContext?.close();await context?.close();await auth.auth.signOut({scope:'local'})
   sql(`DELETE FROM company_settings WHERE user_id='${id}'; DELETE FROM company_members WHERE user_id='${id}'`)
   const removed=await admin.auth.admin.deleteUser(id);assert.ifError(removed.error)
  }
 }}}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-password-tokenhash-boundaries-20261205.json',JSON.stringify({localOnly:true,disposableUsersRemoved:true,noExistingPasswordChanged:true,noPasswordsRecorded:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
