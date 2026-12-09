import { expenseTotals } from '@/lib/currency/expense-totals'
import { parseLocalDate } from '@/lib/dates'
type Row = {date: string; amount: number; currency: string | null; amount_base: number | null; attachment_url: string | null}
export function expenseMonthSummaries(expenses: Row[], baseCurrency: string) {
 const groups = new Map<string, {year:number; month:number; rows:Row[]}>()
 for (const expense of expenses) {
  const date = parseLocalDate(expense.date)
  const year = date.getFullYear(), month = date.getMonth() + 1
  const key = `${year}-${month}`
  if (!groups.has(key)) groups.set(key,{year,month,rows:[]})
  groups.get(key)!.rows.push(expense)
 }
 return [...groups.values()].map(({year,month,rows})=>({year,month,count:rows.length,
  withReceipts:rows.filter(row=>row.attachment_url).length,totals:expenseTotals(rows,baseCurrency)}))
  .sort((a,b)=>b.year-a.year || b.month-a.month)
}
