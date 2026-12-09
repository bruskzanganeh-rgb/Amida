import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {chromium,expect} from '@playwright/test'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
const sql=(query:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const memberMode=process.env.RECOVERY_MEMBER==='1'
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const ownerId=accounts.owner.id
 const prefix=memberMode?'admin-member-recovery':'admin-recovery'
 const service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const email=`recovery-admin-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!'
 const created=await service.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(created.error);const adminId=created.data.user!.id
 const targets:string[]=[],cases:any[]=[];let browser:any
 try{
  sql(`INSERT INTO admin_users(user_id) VALUES('${adminId}')`)
  const setup=await service.rpc('complete_admin_user_setup',{p_admin_id:adminId,p_user_id:adminId,p_email:email,p_company_name:'Recovery test'});assert.ifError(setup.error)
  sql(`UPDATE company_settings SET onboarding_completed=true WHERE user_id='${adminId}'`)
  const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email,password})).error)
  browser=await chromium.launch({headless:true})
  for(const width of [390,1440])for(const mode of ['create','invite']){
   const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
   await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
   try{
    const targetEmail=`recovery-target-${randomUUID()}@example.invalid`
    sql(`CREATE OR REPLACE FUNCTION public.release_recovery_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.email='${targetEmail}' THEN RAISE EXCEPTION 'Controlled setup failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER release_recovery_failure BEFORE INSERT ON company_settings FOR EACH ROW EXECUTE FUNCTION release_recovery_failure();`)
    let result:any
    try{
     const response=await context.request.post('http://127.0.0.1:3102/api/admin/users'+(memberMode?`/${ownerId}/invite-member`:''),{data:{email:targetEmail,password:randomUUID()+'Aa1!',mode},timeout:60000})
     result=await response.json();if(result.userId)targets.push(result.userId)
     assert.equal(response.status(),503);assert.equal(result.setupIncomplete,true)
    }finally{sql('DROP TRIGGER IF EXISTS release_recovery_failure ON company_settings; DROP FUNCTION IF EXISTS public.release_recovery_failure();')}
    if(memberMode){
     const before=await service.from('company_members').select('company_id').eq('user_id',result.userId);assert.ifError(before.error);assert.equal(before.data?.length,0)
    }
    const page=await context.newPage();await page.goto('http://127.0.0.1:3102/admin',{waitUntil:'networkidle',timeout:60000})
    const panel=page.getByRole('region',{name:'Konton att färdigställa'})
    await expect(panel.getByText(targetEmail)).toBeVisible({timeout:30000})
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({path:`../amida/review/${prefix}-${mode}-${width}.png`,fullPage:true})
    const bounds=await panel.boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=width+1)
    await panel.getByRole('button',{name:'Slutför konto'}).click()
    await expect(panel).toHaveCount(0,{timeout:30000})
    const rows=await service.from('company_settings').select('user_id').eq('user_id',result.userId);assert.ifError(rows.error);assert.equal(rows.data?.length,1)
    if(memberMode){
     const member=await service.from('company_members').select('company_id,role').eq('user_id',result.userId).single();assert.ifError(member.error)
     const owner=await service.from('company_members').select('company_id').eq('user_id',ownerId).single();assert.ifError(owner.error)
     assert.equal(member.data?.company_id,owner.data?.company_id);assert.equal(member.data?.role,'member')
     const plan=await service.from('subscriptions').select('plan,company_id').eq('user_id',result.userId).single();assert.ifError(plan.error);assert.equal(plan.data?.plan,'team');assert.equal(plan.data?.company_id,owner.data?.company_id)
    }
    const list=await context.request.get('http://127.0.0.1:3102/api/admin/users/setup-recovery');assert.equal(list.status(),200);assert.deepEqual((await list.json()).requests,[])
    cases.push({width,mode,memberMode,actualCreateReturned503:true,pendingVisible:true,resumedViaUI:true,settingsPersisted:true,pendingCleared:true,panelFitsViewport:true})
    console.log('PASS admin recovery',mode,width)
   }catch(error){ const page=context.pages()[0]; if(page){await page.screenshot({path:'../amida/review/admin-recovery-failure.png',fullPage:true}); console.log('Failure page path',new URL(page.url()).pathname)} throw error }finally{await context.close()}
  }
 }finally{
  if(browser)await browser.close()
  sql('DROP TRIGGER IF EXISTS release_recovery_failure ON company_settings; DROP FUNCTION IF EXISTS public.release_recovery_failure();')
  sql(`DELETE FROM admin_setup_requests WHERE admin_id='${adminId}'; DELETE FROM admin_users WHERE user_id='${adminId}';`)
  for(const id of [...targets,adminId]){ sql(`DELETE FROM company_settings WHERE user_id='${id}';`); assert.ifError((await service.auth.admin.deleteUser(id)).error) }
 }
 fs.writeFileSync(`../amida/review/implementation-${prefix}-browser-20261204.json`,JSON.stringify({localOnly:true,cases,cleanup:true,limitations:['Local invitation creation and recovery verified; recipient invitation acceptance not covered.','No real emails or billing.']},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
