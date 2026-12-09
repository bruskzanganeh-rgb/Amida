export type BillingPrice = {amount:number;currency:string}
export type BillingPrices = Record<`${'pro'|'team'}-${'monthly'|'yearly'}`, BillingPrice> & Partial<Record<`team-max-${'monthly'|'yearly'}`, BillingPrice & {id:string}>>
export function formatBillingPrice(price: BillingPrice, locale: string, divisor=1) {
  const currency = price.currency.toUpperCase()
  const formatter = new Intl.NumberFormat(locale,{style:'currency',currency})
  const digits=formatter.resolvedOptions().maximumFractionDigits ?? 2
  // Stripe represents ISK with two decimal places for compatibility.
  const base = currency==='ISK' ? 100 : 10**digits
  return formatter.format(price.amount/base/divisor)
}
export function annualSavings(monthly:BillingPrice, yearly:BillingPrice) {
  return monthly.currency===yearly.currency && monthly.amount>0 ? Math.max(0,Math.floor((1-yearly.amount/(monthly.amount*12))*100)) : 0
}
