import fs from 'node:fs'
import assert from 'node:assert/strict'
import {getRateServer} from '../lib/currency/exchange'
import {fetchProviderRate} from '../lib/currency/provider'
async function main(){
 const cases=[]
 for(const date of ['2026-01-02','2026-01-04']){
  const server=await getRateServer('EUR','SEK',date)
  const provider=await fetchProviderRate('EUR','SEK',date)
  assert.ok(Number.isFinite(server)&&server>0);assert.equal(server,provider)
  cases.push({date,serverRate:server,sharedProviderRate:provider,equal:true})
 }
 fs.writeFileSync('../amida/review/implementation-currency-provider-live-20261204.json',JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,provider:'https://api.frankfurter.dev',cases,limits:['Public rate lookup only; no expense or invoice written.','Does not validate a rate already stored on historical records.']},null,2))
 console.log('PASS real provider',cases)
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
