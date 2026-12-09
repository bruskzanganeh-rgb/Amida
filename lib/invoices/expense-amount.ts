export type InvoiceExpenseAmount = {amount:number; amount_base:number|null; currency?:string|null}
export async function invoiceExpenseAmount(expense:InvoiceExpenseAmount, invoiceCurrency:string, companyCurrency:string, getRate:(from:string,to:string)=>Promise<number>):Promise<number>{
 const source=expense.currency?.trim().toUpperCase()
 const target=invoiceCurrency.toUpperCase()
 if(!source || !Number.isFinite(expense.amount))throw new Error('Receipt currency or amount missing')
 if(source===target)return expense.amount
 if(target===companyCurrency.toUpperCase() && expense.amount_base!==null && Number.isFinite(expense.amount_base))return expense.amount_base
 const rate=await getRate(source,target)
 if(!Number.isFinite(rate)||rate<=0)throw new Error('Receipt conversion unavailable')
 return Math.round(expense.amount*rate*100)/100
}
