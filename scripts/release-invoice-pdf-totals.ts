import fs from 'node:fs'
import {generateInvoicePdf} from '../lib/pdf/generator'
async function main(){
 const common={company:{company_name:'TEST Amida company',org_number:'TEST',address:'Test address',email:'test@amida.example',phone:'',bank_account:'TEST'},client:{name:'TEST receipt flow',org_number:null,address:'Test client address'},locale:'en',currency:'SEK',lines:[{description:'TEST edited gig A',amount:120,vat_rate:25},{description:'Expense: TEST hotel receipt',amount:330,vat_rate:0},{description:'TEST manual row',amount:50,vat_rate:0}]}
 for(const [name,vat,reverse] of [['corrected',100,false],['mixed',30,false],['reverse',0,true]] as const){
  const pdf=await generateInvoicePdf({...common,invoice:{invoice_number:1,invoice_date:'2026-12-04',due_date:'2027-01-03',subtotal:500,vat_rate:25,vat_amount:vat,total:500+vat,reverse_charge:reverse}})
  fs.writeFileSync(`../amida/review/implementation-invoice-pdf-${name}-20261204.pdf`,pdf)
  console.log('Generated',name,pdf.length)
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
