import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {chromium, expect, type Page} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'

const origin='http://127.0.0.1:3102'
const fixture=(name:string)=>JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.'+name+'.json','utf8'))
const sql=(query:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-qAtX','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim()

async function checkPage(page:Page, plan:string, role:string) {
  const badge=plan==='team'?'Business':plan==='pro'?'Pro':'Free'
  await expect(page.getByRole('button').filter({has:page.getByText(badge,{exact:true})}).first()).toBeVisible()
  const invite=page.getByRole('button',{name:'Create invite',exact:true})
  const hasTeam=plan==='team'
  await expect(page.getByText(hasTeam?'Users belonging to your company':'Business plan required',{exact:true})).toBeVisible()
  if(hasTeam && role==='owner') await expect(invite).toBeVisible()
  else await expect(invite).toHaveCount(0)
  async function get(path:string){
    const res=await page.request.get(origin+path)
    assert.equal(res.status(),200,path)
    return res.json()
  }
  const [quota,tiers]=await Promise.all([get('/api/storage/quota'),get('/api/config/tiers')])
  assert.equal(quota.plan,plan)
  const mb=tiers[plan].storageMb
  assert.ok(Number.isInteger(mb) && mb>=0)
  assert.equal(quota.unlimited,mb===0)
  assert.equal(quota.limitBytes,mb===0?null:mb*1024*1024)
  return {plan,role,storageMb:mb,teamAccess:hasTeam,canInvite:hasTeam && role==='owner'}
}

async function main(){
  const accounts=fixture('accounts'),config=fixture('status')
  assert.equal(config.API_URL,'http://127.0.0.1:58321')
  const owner=accounts.owner.id
  assert.match(owner,/^[a-f0-9-]{36}$/)
  const condition="user_id='"+owner+"' AND status='active'"
  assert.equal(sql('SELECT plan FROM subscriptions WHERE '+condition),'team')
  const browser=await chromium.launch()
  const cases=[]
  try{
    const sessions=[]
    for(const [role,width] of [['owner',1440],['member',390]] as const){
      const jar=new Map<string,string>()
      const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
      const {email,password}=accounts[role]
      assert.ifError((await auth.auth.signInWithPassword({email,password})).error)
      const context=await browser.newContext({viewport:{width,height:900}})
      await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin})))
      const page=await context.newPage()
      sessions.push({page,role,width})
    }
    for(const [index,ownerPlan] of ['team','pro','team'].entries()){
      if(index)sql("UPDATE subscriptions SET plan='"+ownerPlan+"' WHERE "+condition)
      for(const {page,role,width} of sessions){
        if(index) await page.reload({waitUntil:'networkidle'})
        else await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle'})
        const plan=role==='member' && ownerPlan==='pro'?'free':ownerPlan
        cases.push({ownerPlan,width,afterReload:index>0,...await checkPage(page,plan,role)})
      }
    }
  }finally{
    sql("UPDATE subscriptions SET plan='team' WHERE "+condition)
    await browser.close()
  }
  fs.writeFileSync('../amida/review/implementation-plan-reload-20261205.json',JSON.stringify({localOnly:true,planChangedInFixture:true,cases},null,2))
  console.log('Passed initial Business, downgrade and restored Business for owner and member.')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
