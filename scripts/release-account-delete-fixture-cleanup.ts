import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {deleteAccountSafely} from '../lib/account-deletion-server'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 // Only abandoned fixtures that never started deletion; never an in-flight job.
 const ids=sql(`SELECT u.id FROM auth.users u JOIN company_members m ON m.user_id=u.id JOIN companies c ON c.id=m.company_id WHERE c.company_name='Deletion disposable' AND u.email ~ '^delete-[0-9a-f-]+@example[.]invalid$' AND NOT EXISTS(SELECT 1 FROM account_deletion_progress p WHERE p.user_id=u.id)`).split('\n').filter(Boolean)
 for(const id of ids){assert.match(id,/^[0-9a-f-]{36}$/);assert.equal(await deleteAccountSafely(admin,id,config.API_URL),'completed');sql(`DELETE FROM account_deletion_receipts WHERE user_id='${id}'; DELETE FROM account_deletion_progress WHERE user_id='${id}';`)}
 console.log('Removed abandoned local deletion fixtures:',ids.length)
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
