import { authorizeEmailAttachments } from '@/lib/invoices/authorize-email-attachments'
/** Real fixtures in two disposable local companies. No empty-data success. */
import {beforeAll,afterAll,describe,it,expect} from 'vitest'
import {createClient} from '@supabase/supabase-js'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {TEST_COMPANY_ID,TEST_OWNER_ID,OTHER_COMPANY_ID,OTHER_USER_ID} from './local-config'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
const client=()=>createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{auth:{persistSession:false,autoRefreshToken:false,storageKey:randomUUID()}})
const user=client(),other=client()
const tables=['clients','gig_types','positions','gigs','gig_dates','contacts','expenses','invoices'] as const
const fixtures=[{company:TEST_COMPANY_ID,user:TEST_OWNER_ID,ids:Object.fromEntries(tables.map(t=>[t,randomUUID()]))},{company:OTHER_COMPANY_ID,user:OTHER_USER_ID,ids:Object.fromEntries(tables.map(t=>[t,randomUUID()]))}]
beforeAll(async()=>{
 for(const [c,email,password] of [[user,process.env.E2E_EMAIL,process.env.E2E_PASSWORD],[other,process.env.AMIDA_OTHER_EMAIL,process.env.AMIDA_OTHER_PASSWORD]] as const){
  const {error}=await c.auth.signInWithPassword({email:email!,password:password!});expect(error).toBeNull()
 }
 for(const f of fixtures){const i=f.ids;const common=`'${f.company}','${f.user}'`
 sql(`BEGIN;
 INSERT INTO clients(id,name,company_id,user_id) VALUES('${i.clients}','Isolation client',${common});
 INSERT INTO gig_types(id,name,vat_rate,company_id,user_id) VALUES('${i.gig_types}','Isolation type',0,${common});
 INSERT INTO positions(id,name,company_id,user_id) VALUES('${i.positions}','Isolation role',${common});
 INSERT INTO gigs(id,gig_type_id,date,fee,project_name,status,company_id,user_id) VALUES('${i.gigs}','${i.gig_types}','2099-01-01',100,'Isolation gig','accepted',${common});
 INSERT INTO gig_dates(id,gig_id,date,company_id,user_id) VALUES('${i.gig_dates}','${i.gigs}','2099-01-01',${common});
 INSERT INTO contacts(id,client_id,name,company_id,user_id) VALUES('${i.contacts}','${i.clients}','Isolation contact',${common});
 INSERT INTO expenses(id,date,supplier,amount,company_id,user_id) VALUES('${i.expenses}','2099-01-01','Isolation expense',100,${common});
 INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,company_id,user_id) VALUES('${i.invoices}','${i.clients}',991,'2099-01-01','2099-02-01',100,0,0,100,${common});
 COMMIT;`)
 }
})
afterAll(()=>{
 for(const f of fixtures) for(const table of ['invoices','expenses','contacts','gig_dates','gigs','positions','gig_types','clients'])sql(`DELETE FROM public.${table} WHERE id='${f.ids[table]}'`)
})
describe('Tenant isolation with confirmed fixtures',()=>{
 for(const table of tables){
  it(`${table}: ${table==='contacts'?'legacy direct access stays denied':'owner reads the exact fixture'}`,async()=>{
   const {data,error}=await other.from(table).select('id').eq('id',fixtures[1].ids[table]);if(table==='contacts'){expect(error?.code).toBe('42501');expect(data).toBeNull()}else{expect(error).toBeNull();expect(data).toEqual([{id:fixtures[1].ids[table]}])}
  })
  it(`${table}: another company cannot read it`,async()=>{
   expect(sql(`SELECT count(*) FROM ${table} WHERE id='${fixtures[1].ids[table]}'`)).toBe('1')
   const {data,error}=await user.from(table).select('id').eq('id',fixtures[1].ids[table]);if(table==='contacts'){expect(error?.code).toBe('42501');expect(data).toBeNull()}else{expect(error).toBeNull();expect(data).toEqual([])}
  })
 }
 for(const table of ['clients','gig_types','positions','contacts'] as const){
  it(`${table}: cross-company update and delete leave fixture unchanged`,async()=>{
   const id=fixtures[1].ids[table];const before=sql(`SELECT row_to_json(t) FROM ${table} t WHERE id='${id}'`)
   const update=await user.from(table).update({name:'Unauthorized'}).eq('id',id).select('id')
   expect(update.error===null||update.error.code==='42501').toBe(true);expect(update.data??[]).toEqual([])
   const deletion=await user.from(table).delete().eq('id',id).select('id')
   expect(deletion.error===null||deletion.error.code==='42501').toBe(true);expect(deletion.data??[]).toEqual([])
   expect(sql(`SELECT row_to_json(t) FROM ${table} t WHERE id='${id}'`)).toBe(before)
  })
 }
 it('rejects a valid cross-company client insert for authorization, not missing fields',async()=>{
  const id=randomUUID();const {error}=await user.from('clients').insert({id,name:'Forbidden',company_id:OTHER_COMPANY_ID,user_id:TEST_OWNER_ID})
  try{expect(error?.code).toBe('42501');expect(sql(`SELECT count(*) FROM clients WHERE id='${id}'`)).toBe('0')}finally{sql(`DELETE FROM clients WHERE id='${id}'`)}
 })
 it('same role name works in different companies but stays unique inside one company',async()=>{
  const a=await user.from('positions').select('id,name').eq('id',fixtures[0].ids.positions)
  const b=await other.from('positions').select('id,name').eq('id',fixtures[1].ids.positions)
  expect(a.error).toBeNull();expect(b.error).toBeNull()
  expect(a.data).toEqual([{id:fixtures[0].ids.positions,name:'Isolation role'}])
  expect(b.data).toEqual([{id:fixtures[1].ids.positions,name:'Isolation role'}])
  const id=randomUUID()
  try{
   const duplicate=await user.from('positions').insert({name:'Isolation role'}).select('id')
   expect(duplicate.error?.code).toBe('23505')
   expect(sql(`SELECT count(*) FROM positions WHERE id='${id}'`)).toBe('0')
  }finally{sql(`DELETE FROM positions WHERE company_id='${TEST_COMPANY_ID}' AND name='Isolation role' AND id<>'${fixtures[0].ids.positions}'`)}
 })

 it('both companies can create the same new role through the app data API',async()=>{
  const name=`Shared role ${randomUUID()}`
  try{
   const first=await user.from('positions').insert({name}).select('id,company_id').single()
   const second=await other.from('positions').insert({name}).select('id,company_id').single()
   expect(first.error).toBeNull();expect(second.error).toBeNull()
   expect(first.data?.company_id).toBe(TEST_COMPANY_ID);expect(second.data?.company_id).toBe(OTHER_COMPANY_ID)
   expect(first.data?.id).not.toBe(second.data?.id)
  }finally{sql(`DELETE FROM positions WHERE name='${name}' AND company_id IN ('${TEST_COMPANY_ID}','${OTHER_COMPANY_ID}')`)}
 })

})

it('invoice import rejects another company client and rolls back numbering',async()=>{
 const id=randomUUID(),before=sql(`SELECT next_invoice_number FROM companies WHERE id='${TEST_COMPANY_ID}'`)
 const payload={id,client_id:fixtures[1].ids.clients,invoice_number:0,invoice_date:'2026-12-01',due_date:'2026-12-31',subtotal:100,vat_rate:25,vat_amount:25,total:125,original_pdf_url:'https://example.invalid/invoice.pdf'}
 try {
  const result=await user.rpc('import_invoice_with_client',{p_invoice:payload,p_new_client_name:null})
  expect(result.error?.code).toBe('42501')
  expect(sql(`SELECT count(*) FROM invoices WHERE id='${id}'`)).toBe('0')
  expect(sql(`SELECT next_invoice_number FROM companies WHERE id='${TEST_COMPANY_ID}'`)).toBe(before)
  const foreignBefore=sql(`SELECT next_invoice_number FROM companies WHERE id='${OTHER_COMPANY_ID}'`)
  expect((await user.rpc('allocate_import_invoice_number',{p_company_id:OTHER_COMPANY_ID,p_requested:0})).error?.code).toBe('42501')
  expect(sql(`SELECT next_invoice_number FROM companies WHERE id='${OTHER_COMPANY_ID}'`)).toBe(foreignBefore)
 } finally {sql(`DELETE FROM invoices WHERE id='${id}'`)}
})

it('invoice import cannot attach an unverified original file',async()=>{
 const id=randomUUID(),before=sql(`SELECT next_invoice_number FROM companies WHERE id='${TEST_COMPANY_ID}'`)
 try {
  const result=await user.rpc('import_invoice_with_client',{p_invoice:{id,client_id:fixtures[0].ids.clients,invoice_number:0,invoice_date:'2026-12-01',due_date:'2026-12-31',subtotal:100,vat_rate:25,vat_amount:25,total:125,original_pdf_url:'https://example.invalid/storage/v1/object/public/expenses/foreign.pdf'},p_new_client_name:null})
  expect(result.error?.code).toBe('42501')
  expect(sql(`SELECT count(*) FROM invoices WHERE id='${id}'`)).toBe('0')
  expect(sql(`SELECT next_invoice_number FROM companies WHERE id='${TEST_COMPANY_ID}'`)).toBe(before)
 } finally {sql(`DELETE FROM invoices WHERE id='${id}'; UPDATE companies SET next_invoice_number=${before} WHERE id='${TEST_COMPANY_ID}'`)}
})

it('email attachments authorize actual readable linked receipt and reject foreign receipt URL', async()=>{
 const own=fixtures[0],foreign=fixtures[1]
 const ownUrl=`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/expenses/${own.ids.expenses}.pdf`
 const foreignUrl=`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/expenses/${foreign.ids.expenses}.pdf`
 sql(`UPDATE expenses SET gig_id='${own.ids.gigs}',attachment_url='${ownUrl}' WHERE id='${own.ids.expenses}'; UPDATE expenses SET gig_id='${foreign.ids.gigs}',attachment_url='${foreignUrl}' WHERE id='${foreign.ids.expenses}'`)
 try {
  await expect(authorizeEmailAttachments(user as never,{id:own.ids.invoices,gig_id:own.ids.gigs},[ownUrl])).resolves.toBeUndefined()
  await expect(authorizeEmailAttachments(user as never,{id:own.ids.invoices,gig_id:own.ids.gigs},[foreignUrl])).rejects.toThrow('Nothing was sent')
  await expect(authorizeEmailAttachments(user as never,{id:own.ids.invoices,gig_id:null},[ownUrl])).rejects.toThrow('Nothing was sent')
 } finally { sql(`UPDATE expenses SET gig_id=NULL,attachment_url=NULL WHERE id IN('${own.ids.expenses}','${foreign.ids.expenses}')`) }
})


it('reminder history follows invoice visibility and rejects foreign invoice inserts',async()=>{
 const ownInvoice=fixtures[0].ids.invoices,foreignInvoice=fixtures[1].ids.invoices
 const shared=randomUUID(),foreign=randomUUID()
 try{
  // Retain an earlier teammate sender: history remains attached to the company invoice.
  sql(`INSERT INTO invoice_reminders(id,invoice_id,user_id,sent_to,subject,reminder_number) VALUES('${shared}','${ownInvoice}','${OTHER_USER_ID}','test@amida.example','Shared history',1),('${foreign}','${foreignInvoice}','${OTHER_USER_ID}','test@amida.example','Foreign history',1)`)
  const own=await user.from('invoice_reminders').select('id').eq('id',shared)
  expect(own.error).toBeNull();expect(own.data).toEqual([{id:shared}])
  const hidden=await user.from('invoice_reminders').select('id').eq('id',foreign)
  expect(hidden.error).toBeNull();expect(hidden.data).toEqual([])
  const denied=await user.from('invoice_reminders').insert({invoice_id:foreignInvoice,user_id:TEST_OWNER_ID,sent_to:'test@amida.example',subject:'Forbidden',reminder_number:2}).select('id')
  expect(denied.error?.code).toBe('42501')
  expect(sql(`SELECT count(*) FROM invoice_reminders WHERE invoice_id='${foreignInvoice}' AND user_id='${TEST_OWNER_ID}'`)).toBe('0')
 }finally{sql(`DELETE FROM invoice_reminders WHERE id IN('${shared}','${foreign}')`)}
})

it('allocates reminder numbers atomically and replays one accepted message without duplicate history',async()=>{
 const invoice=fixtures[0].ids.invoices,marker=randomUUID()
 const service=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}})
 const payload=(suffix:string)=>({p_user_id:TEST_OWNER_ID,p_invoice_id:invoice,p_provider_message_id:marker+'-'+suffix,p_sent_to:'test@amida.example',p_subject:'Atomic reminder',p_message:null})
 const baseline=Number(sql(`SELECT coalesce(max(reminder_number),0) FROM invoice_reminders WHERE invoice_id='${invoice}'`))
 try{
  const results=await Promise.all(Array.from({length:12},(_,i)=>service.rpc('record_accepted_reminder',payload(String(i)))))
  for(const result of results)expect(result.error).toBeNull()
  expect(results.map(r=>r.data.reminder_number).sort((a,b)=>a-b)).toEqual(Array.from({length:12},(_,i)=>baseline+i+1))
  const same=await Promise.all(Array.from({length:12},()=>service.rpc('record_accepted_reminder',payload('same'))))
  for(const result of same)expect(result.error).toBeNull()
  expect(new Set(same.map(r=>r.data.id)).size).toBe(1)
  expect(same.filter(r=>!r.data.replayed)).toHaveLength(1)
  expect(same.every(r=>r.data.reminder_number===baseline+13)).toBe(true)
  const mismatch=await service.rpc('record_accepted_reminder',{...payload('same'),p_subject:'Changed payload'})
  expect(mismatch.error?.code).toBe('22023')
  const foreign=await service.rpc('record_accepted_reminder',{...payload('foreign'),p_user_id:OTHER_USER_ID})
  expect(foreign.error?.code).toBe('42501')
  const browser=await user.rpc('record_accepted_reminder',payload('browser'))
  expect(browser.error?.code).toBe('42501')
  expect(sql(`SELECT count(*) FROM invoice_reminders WHERE provider_message_id LIKE '${marker}-%'`)).toBe('13')
 }finally{sql(`DELETE FROM invoice_reminders WHERE provider_message_id LIKE '${marker}-%'`)}
})
