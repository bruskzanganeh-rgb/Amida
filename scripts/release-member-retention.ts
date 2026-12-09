import fs from 'node:fs'
import {extractText} from 'unpdf'
import {chromium,expect} from '@playwright/test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'

const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
assert.equal(config.API_URL,'http://127.0.0.1:58321')
const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()

async function account(){
 const email=randomUUID()+'@example.invalid',password=randomUUID()+'Aa1!'
 const created=await admin.auth.admin.createUser({email,password,email_confirm:true})
 assert.ifError(created.error)
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email,password})).error)
 return {id:created.data.user!.id,client,jar,cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')}
}

async function run(mode:'personal'|'shared'){
 const owner=await account(),member=await account()
 const cid=randomUUID(),gig=randomUUID(),type=randomUUID(),client=randomUUID(),invoice=randomUUID(),expense=randomUUID(),outlay=randomUUID()
 const file=member.id+'/'+randomUUID()+'.pdf',bytes=Buffer.from('local synthetic receipt')
 try{
  sql(`BEGIN;
   INSERT INTO companies(id,company_name,gig_visibility) VALUES('${cid}','Retention test','${mode}');
   INSERT INTO company_members(company_id,user_id,role) VALUES('${cid}','${owner.id}','owner'),('${cid}','${member.id}','member');
   INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
    VALUES('${owner.id}','Retention test','','','owner@example.invalid','','','SEK',true);
   UPDATE company_members SET full_name='Alexandra Lindström Westerberg' WHERE company_id='${cid}' AND user_id='${member.id}';
   INSERT INTO expenses(id,company_id,user_id,date,supplier,amount,is_private)
    VALUES('${outlay}','${cid}','${member.id}',current_date,'Test travel',175,true);
   INSERT INTO subscriptions(company_id,user_id,plan,status) VALUES('${cid}','${owner.id}','team','active'),('${cid}','${member.id}','team','active');
   INSERT INTO clients(id,user_id,company_id,name) VALUES('${client}','${member.id}','${cid}','Test venue');
   INSERT INTO gig_types(id,user_id,company_id,name,vat_rate) VALUES('${type}','${member.id}','${cid}','Test concert',0);
   INSERT INTO gigs(id,user_id,company_id,client_id,gig_type_id,date,fee) VALUES('${gig}','${member.id}','${cid}','${client}','${type}',current_date,2400);
   INSERT INTO gig_dates(user_id,company_id,gig_id,date) VALUES('${member.id}','${cid}','${gig}',current_date);
   INSERT INTO invoices(id,company_id,user_id,client_id,gig_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total)
    VALUES('${invoice}','${cid}','${member.id}','${client}','${gig}',1,current_date,current_date+30,2400,0,0,2400);
   INSERT INTO invoice_lines(invoice_id,company_id,user_id,description,amount,vat_rate,sort_order) VALUES
    ('${invoice}','${cid}','${member.id}','Concert performance',2100,0,1),
    ('${invoice}','${cid}','${member.id}','Hotel reimbursement',300,0,2);
   INSERT INTO expenses(id,company_id,user_id,gig_id,date,supplier,amount,attachment_url)
    VALUES('${expense}','${cid}','${member.id}','${gig}',current_date,'Test hotel',300,'${file}');
   COMMIT;`)
  assert.ifError((await member.client.storage.from('expenses').upload(file,bytes,{contentType:'application/pdf'})).error)
  let originalPreview = ''
  const checkTeam=async(after:boolean)=>{
   const inv=await owner.client.from('invoices').select('total,client_id,gig_id').eq('id',invoice).single()
   assert.ifError(inv.error);assert.equal(Number(inv.data!.total),2400);assert.equal(inv.data!.client_id,client)
   assert.equal(inv.data!.gig_id,after && mode==='personal'?null:gig)
   const lines=await owner.client.from('invoice_lines').select('description,amount,vat_rate').eq('invoice_id',invoice).order('sort_order')
   assert.ifError(lines.error)
   assert.deepEqual(lines.data, [
    {description:'Concert performance',amount:2100,vat_rate:0},
    {description:'Hotel reimbursement',amount:300,vat_rate:0},
   ])
   const preview=await fetch('http://127.0.0.1:3102/api/invoices/'+invoice+'/pdf',{headers:{Cookie:owner.cookie}})
   assert.equal(preview.status,200)
   assert.match(preview.headers.get('content-type')||'',/application\/pdf/)
   const {text}=await extractText(new Uint8Array(await preview.arrayBuffer()),{mergePages:true})
   for(const expected of ['Concert performance','Hotel reimbursement','Test venue']) assert.ok(text.includes(expected),expected)
   assert.match(text.replace(/\s/g,''),/2[,.]?400/)
   if(after) assert.equal(text,originalPreview)
   else originalPreview=text
   const fees=await owner.client.from('gigs').select('id').eq('id',gig)
   assert.ifError(fees.error);assert.equal(fees.data!.length,mode==='shared'?1:0)
   const expenses=await owner.client.from('expenses').select('amount,attachment_url').eq('id',expense).single()
   assert.ifError(expenses.error);assert.equal(Number(expenses.data!.amount),300)
   const payers=await owner.client.from('expenses').select('id,user_id,reimbursement_payer_name').in('id',[expense,outlay])
   assert.ifError(payers.error);assert.equal(payers.data!.length,2)
   for(const row of payers.data!){
    assert.equal(row.reimbursement_payer_name,after && row.id===outlay?'Alexandra Lindström Westerberg':null)
    assert.equal(row.user_id,after?null:member.id)
   }
   const downloaded=await owner.client.storage.from('expenses').download(expenses.data!.attachment_url)
   assert.ifError(downloaded.error);assert.deepEqual(Buffer.from(await downloaded.data!.arrayBuffer()),bytes)
  }
  await checkTeam(false)
  if(mode==='personal'){
   sql(`INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed,locale)
    VALUES('${member.id}','Test musician','','','musician@example.invalid','','','SEK',true,'en');
    UPDATE company_members SET removed_at=now(),full_name=NULL WHERE user_id='${member.id}' AND company_id='${cid}'`)
   const browser=await chromium.launch()
   try{
    const origin='http://127.0.0.1:3102'
    const context=await browser.newContext({viewport:{width:390,height:844}})
    await context.addCookies([...member.jar].map(([name,value])=>({name,value,url:origin})))
    await context.addCookies([{name:'NEXT_LOCALE',value:'en',url:origin}])
    const page=await context.newPage()
    await page.goto(origin+'/settings?tab=account')
    await page.getByRole('button',{name:'Delete my account',exact:true}).click()
    const dialog=page.getByRole('alertdialog')
    await dialog.locator('#delete-confirm').fill('DELETE')
    const submit=dialog.getByRole('button',{name:'Delete my account',exact:true})
    await submit.click()
    const field=dialog.locator('#reimbursement-name')
    await expect(field).toBeFocused({timeout:20000})
    await expect(submit).toBeDisabled()
    assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${member.id}'`),'1')
    await field.fill('Alexandra Lindström Westerberg')
    await submit.click()
    await expect(page).toHaveURL(/\/login/,{timeout:30000})
    console.log('PASS former member supplied missing name in account closure')
   }finally{await browser.close()}
  }else{
  const res=await fetch('http://127.0.0.1:3102/api/account',{method:'DELETE',headers:{Cookie:member.cookie,'X-Amida-Account':member.id}})
  assert.equal(res.status,200,await res.text())
  }
  assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${member.id}'`),'0')
  await checkTeam(true)
  assert.equal(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${gig}'`),mode==='shared'?'1':'0')
  if(mode==='shared'){
   const browser=await chromium.launch()
   try{
    const origin='http://127.0.0.1:3102'
    const context=await browser.newContext()
    await context.addCookies([...owner.jar].map(([name,value])=>({name,value,url:origin})))
    const page=await context.newPage()
    for(const width of [390,1440]){
     await page.setViewportSize({width,height:width===390?844:950})
     await page.goto(origin+'/expenses')
     const label=page.getByText(/Alexandra Lindström Westerberg/).filter({visible:true}).first()
     await label.scrollIntoViewIfNeeded({timeout:20000})
     assert.ok(await label.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return r.left>=0 && r.right<=innerWidth && el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1
     }))
     await page.screenshot({path:'../amida/review/implementation-member-retention-'+width+'-20261205.png'})
     console.log('PASS payer label',width)
    }
   }finally{await browser.close()}
  }
  console.log('PASS member deletion',mode)
 }finally{
  await admin.storage.from('expenses').remove([file])
  sql(`DELETE FROM account_deletion_receipts WHERE user_id='${member.id}'; DELETE FROM account_deletion_progress WHERE user_id='${member.id}';
   DELETE FROM expenses WHERE company_id='${cid}'; DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM gigs WHERE id='${gig}';
   DELETE FROM clients WHERE id='${client}'; DELETE FROM gig_types WHERE id='${type}'; DELETE FROM subscriptions WHERE user_id IN ('${owner.id}','${member.id}');
   DELETE FROM company_settings WHERE user_id IN ('${owner.id}','${member.id}'); DELETE FROM company_members WHERE company_id='${cid}'; DELETE FROM companies WHERE id='${cid}';`)
  for(const id of [member.id,owner.id])if(sql(`SELECT count(*) FROM auth.users WHERE id='${id}'`)==='1')assert.ifError((await admin.auth.admin.deleteUser(id)).error)
 }
}
async function main(){await run('shared');await run('personal')}
main().catch(e=>{console.error(e.message);process.exitCode=1})
