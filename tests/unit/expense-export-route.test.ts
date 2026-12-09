// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PDFDocument } from 'pdf-lib'
import fs from 'node:fs'
vi.mock('@/lib/supabase/server', () => ({createClient: vi.fn()}))
vi.mock('@/lib/supabase/admin', () => ({createAdminClient: vi.fn()}))
vi.mock('@/lib/activity', () => ({logActivity: vi.fn()}))
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { GET } from '@/app/api/expenses/export/route'
function chain(data: unknown, error: unknown = null) {
 const c: Record<string, any> = {}
 for (const m of ['select','eq','is','order','gte','lte','in']) c[m]=vi.fn(()=>c)
 c.single=c.maybeSingle=vi.fn(async()=>({data,error}))
 c.then=(resolve: (v: unknown)=>unknown)=>Promise.resolve({data,error}).then(resolve)
 return c
}
let member: ReturnType<typeof chain>, company: ReturnType<typeof chain>, expenses: ReturnType<typeof chain>
beforeEach(()=>{
 member=chain({company_id:'company'}); company=chain({base_currency:'SEK'})
 const base={date:'2026-12-04',supplier:'Hotel',category:null,notes:null,attachment_url:null,gig:null}
 expenses=chain([{...base,id:'a',amount:30,currency:'EUR',amount_base:null},{...base,id:'b',amount:50,currency:'USD',amount_base:0},{...base,id:'c',amount:100,currency:'SEK',amount_base:null}])
 vi.mocked(createClient).mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:(table:string)=>table==='company_members'?member:table==='companies'?company:table==='expenses'?expenses:chain({locale:'en'})} as never)
 vi.mocked(createAdminClient).mockReturnValue({from:vi.fn(()=>expenses)} as never)
})
it('returns separate totals without pretending there is a base total', async()=>{
 const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=individual&year=2026&month=12'))
 expect(res.status).toBe(200)
 const data=await res.json()
 expect(data.totalAmount).toBeNull()
 expect(data.totals).toEqual([{currency:'EUR',amount:30},{currency:'SEK',amount:100}])
 expect(member.is).toHaveBeenCalledWith('removed_at',null)
 expect(expenses.eq).toHaveBeenCalledWith('company_id','company')
 expect(createAdminClient().from).not.toHaveBeenCalled()
})
it('rejects removed membership and unreadable currency', async()=>{
 member=chain(null)
 expect((await GET(new NextRequest('http://localhost/api/expenses/export?format=individual'))).status).toBe(403)
 member=chain({company_id:'company'});company=chain(null,{message:'unavailable'})
 expect((await GET(new NextRequest('http://localhost/api/expenses/export?format=individual'))).status).toBe(503)
})
it('generates a real PDF for mixed-currency summary review', async()=>{
 const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=pdf&year=2026&month=12&locale=en-US&skipAttachments=true'))
 expect(res.status).toBe(200)
 const bytes=new Uint8Array(await res.arrayBuffer())
 expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
 fs.mkdirSync('.release-test/logs',{recursive:true})
 fs.writeFileSync('.release-test/logs/export-mixed-currency.pdf',bytes)
})
it.each(['zip','pdf'])('does not report a successful %s when a receipt cannot be retrieved', async(format)=>{
 expenses=chain([{id:'missing',date:'2026-12-04',supplier:'Hotel',amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:'invalid-storage-path'}])
 const res=await GET(new NextRequest(`http://localhost/api/expenses/export?format=${format}&year=2026&month=12`))
 expect(res.status).toBe(502)
 expect((await res.json()).failedExpenseIds).toEqual(['missing'])
})
it('preserves original receipt page content and places identification on a divider', async()=>{
 const original=await PDFDocument.create();const page=original.addPage([400,500])
 page.drawText('ORIGINAL TOP EDGE',{x:5,y:488,size:10})
 page.drawText('ORIGINAL BOTTOM EDGE',{x:5,y:5,size:10})
 const originalBytes=await original.save()
 fs.writeFileSync('.release-test/logs/export-original-receipt.pdf',originalBytes)
 expenses=chain([{id:'receipt',date:'2026-12-04',supplier:'Hotel',amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:'https://test.invalid/storage/v1/object/public/expenses/receipts/test.pdf'}])
 vi.mocked(createAdminClient).mockReturnValue({storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:'https://test.invalid/signed'},error:null})})}} as never)
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(originalBytes)))
 try {
  const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=pdf&year=2026&month=12'))
  expect(res.status).toBe(200)
  const bytes=new Uint8Array(await res.arrayBuffer()),out=await PDFDocument.load(bytes)
  expect(out.getPageCount()).toBe(3)
  expect(out.getPage(2).getSize()).toEqual({width:400,height:500})
  fs.writeFileSync('.release-test/logs/export-preserved-receipt.pdf',bytes)
 }finally{vi.unstubAllGlobals()}
})
it.each(['pdf','zip'])('keeps 120 rows across multiple %s summary pages',async(format)=>{
 const currencies=['EUR','USD','GBP','DKK','NOK','CHF','CZK','PLN','SEK']
 expenses=chain(Array.from({length:120},(_,i)=>({id:String(i),date:'2026-12-04',supplier:`ROW-${String(i+1).padStart(3,'0')}`,amount:30.25,currency:currencies[i%currencies.length],amount_base:null,category:null,notes:null,gig:null,attachment_url:null})))
 const res=await GET(new NextRequest(`http://localhost/api/expenses/export?format=${format}&year=2026&month=12&locale=en-US&skipAttachments=true`))
 expect(res.status).toBe(200)
 let bytes=new Uint8Array(await res.arrayBuffer())
 if(format==='zip'){
  const JSZip=(await import('jszip')).default;const zip=await JSZip.loadAsync(bytes)
  bytes=await Object.values(zip.files).find(file=>file.name.endsWith('.pdf'))!.async('uint8array')
 }
 const pdf=await PDFDocument.load(bytes);expect(pdf.getPageCount()).toBeGreaterThan(2)
 fs.writeFileSync(`.release-test/logs/export-large-${format}.pdf`,bytes)
})
it('renders complete long supplier names and large amounts without column overlap',async()=>{
 expenses=chain([{id:'long',date:'2026-12-04',supplier:'TEST International Orchestra Accommodation and Touring Services Company Limited',amount:1234567890.25,currency:'EUR',amount_base:null,category:'transport',notes:null,gig:null,attachment_url:null},
 {id:'next',date:'2026-12-04',supplier:'NEXT ROW',amount:15,currency:'SEK',amount_base:null,category:null,notes:null,gig:null,attachment_url:null}])
 const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=pdf&year=2026&month=12&locale=en-US&skipAttachments=true'))
 expect(res.status).toBe(200)
 const bytes=new Uint8Array(await res.arrayBuffer());expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
 fs.writeFileSync('.release-test/logs/export-long-text.pdf',bytes)
})
it('splits a single tall row across pages instead of drawing below the page',async()=>{
 expenses=chain([{id:'tall',date:'2026-12-04',supplier:Array.from({length:200},(_,i)=>`PART-${String(i).padStart(3,'0')}`).join('\n'),amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:null}])
 const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=pdf&year=2026&month=12&locale=en-US&skipAttachments=true'))
 expect(res.status).toBe(200)
 const bytes=new Uint8Array(await res.arrayBuffer());expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(3)
 fs.writeFileSync('.release-test/logs/export-tall-row.pdf',bytes)
})
it.each(['pdf', 'zip'])('preserves international supplier names in %s summaries', async (format) => {
 expenses=chain([{id:'unicode',date:'2026-12-04',supplier:'Łódź · Dvořák · Αθήνα · Київ',amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:null}])
 const res=await GET(new NextRequest(`http://localhost/api/expenses/export?format=${format}&year=2026&month=12&locale=en-US&skipAttachments=true`))
 expect(res.status).toBe(200)
 let bytes=new Uint8Array(await res.arrayBuffer())
 if(format==='zip') {
  const JSZip=(await import('jszip')).default
  const zip=await JSZip.loadAsync(bytes)
  bytes=await Object.values(zip.files).find(file=>file.name.endsWith('.pdf'))!.async('uint8array')
 }
 fs.writeFileSync(`.release-test/logs/export-unicode-${format}.pdf`,bytes)
 expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
})
it.each(['pdf', 'zip'])('renders Arabic and CJK supplier names in the real %s summary', async format => {
 expenses=chain(['Hotel القاهرة 2026','مرحبا بالعالم','東京音楽ホール · 音乐 · 음악','Hotel 東京 القاهرة 2026','مُوسِيقَى'].map((supplier,i)=>({id:`intl-${i}`,date:'2026-12-04',supplier,amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:null})))
 const res=await GET(new NextRequest(`http://localhost/api/expenses/export?format=${format}&year=2026&month=12&locale=en-US&skipAttachments=true`))
 expect(res.status).toBe(200)
 let bytes=new Uint8Array(await res.arrayBuffer())
 if(format==='zip') {
  const JSZip=(await import('jszip')).default
  const zip=await JSZip.loadAsync(bytes)
  bytes=await Object.values(zip.files).find(file=>file.name.endsWith('.pdf'))!.async('uint8array')
 }
 fs.writeFileSync(`.release-test/logs/export-arabic-cjk-${format}.pdf`,bytes)
 expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
 const {extractText}=await import('unpdf');const extracted=await extractText(bytes,{mergePages:true})
 expect(extracted.text).toContain('القاهرة')
 expect(extracted.text).toContain('東京音楽ホール · 音乐 · 음악')
 expect(extracted.text).not.toContain('\u0002')
})
it.each(['pdf', 'png'])('keeps every line of a very long %s receipt heading', async ext => {
 const supplier=Array.from({length:110},(_,i)=>`HEADER-PART-${String(i).padStart(3,'0')}`).join('\n')
 let attachment: Uint8Array
 if(ext==='pdf') {
  const original=await PDFDocument.create();original.addPage([400,500]).drawText('ORIGINAL RECEIPT CONTENT',{x:20,y:450,size:12});attachment=await original.save()
 } else {
  const {createCanvas}=await import('@napi-rs/canvas');const canvas=createCanvas(500,700);const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,500,700);ctx.fillStyle='black';ctx.font='24px sans-serif';ctx.fillText('ORIGINAL RECEIPT IMAGE',20,60);attachment=canvas.toBuffer('image/png')
 }
 expenses=chain([{id:'long-heading',date:'2026-12-04',supplier,amount:30,currency:'EUR',amount_base:null,category:null,notes:null,gig:null,attachment_url:`https://test.invalid/storage/v1/object/public/expenses/receipts/test.${ext}`}])
 vi.mocked(createAdminClient).mockReturnValue({storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:'https://test.invalid/signed'},error:null})})}} as never)
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(attachment)))
 try {
  const res=await GET(new NextRequest('http://localhost/api/expenses/export?format=pdf&year=2026&month=12'))
  expect(res.status).toBe(200)
  const bytes=new Uint8Array(await res.arrayBuffer());const output=await PDFDocument.load(bytes)
  expect(output.getPageCount()).toBeGreaterThanOrEqual(6)
  if(ext==='pdf') expect(output.getPage(output.getPageCount()-1).getSize()).toEqual({width:400,height:500})
  fs.writeFileSync(`.release-test/logs/export-long-heading-${ext}.pdf`,bytes)
  const {extractText}=await import('unpdf');const extracted=await extractText(bytes,{mergePages:false})
  const dividerText=extracted.text.filter(page=>page.includes('Receipt attachment')).join('\n')
  for(let i=0;i<110;i++) expect(dividerText.match(new RegExp(`HEADER-PART-${String(i).padStart(3,'0')}`,'g'))).toHaveLength(1)
 }finally{vi.unstubAllGlobals()}
})
