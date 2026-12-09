import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   const phase=process.argv.includes('--after')?'after':'before'
   for(const tab of ['company','account']){
    await page.goto('http://127.0.0.1:3102/settings?tab='+tab,{waitUntil:'networkidle',timeout:60000})
    await expect(page.getByRole('tab',{name:tab==='company'?'Company':'Account',exact:true})).toBeVisible()
    await page.screenshot({path:`../amida/review/settings-layout-${phase}-${role}-${tab}-${width}.png`,fullPage:true})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No page overflow')
    if(tab==='company'){
     await expect(page.locator('#full_name')).toBeEnabled()
     if(role==='member') await expect(page.locator('#company_name')).toBeDisabled()
     else await expect(page.locator('#company_name')).toBeEnabled()
     await page.locator('main').evaluateAll(nodes=>nodes.forEach(node=>{node.scrollTop=node.scrollHeight}))
     await page.evaluate(()=>document.querySelectorAll<HTMLElement>('*').forEach(node=>{
      if(['auto','scroll'].includes(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight)node.scrollTop=node.scrollHeight
     }))
     await page.screenshot({path:`../amida/review/settings-layout-${phase}-${role}-${tab}-bottom-${width}.png`,fullPage:true})
    }

    const buttons=await page.locator('[role=tabpanel] [data-slot=button]:visible').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent?.trim(),width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})))
    if(width<768 && buttons.some(b=>b.height<44)) console.log(JSON.stringify(await page.evaluate(()=>({settingsClass:document.querySelector('[data-slot=tabs]')?.className,rules:[...document.styleSheets].flatMap(sheet=>{try{return [...sheet.cssRules].map(r=>r.cssText).filter(t=>t.includes('amida-settings'))}catch{return []}})}))))
    if(width<768) for(const button of buttons) assert.ok(button.height>=44 && button.width>=44,`Touch target: ${button.label} ${button.width}x${button.height}`)
    if(tab==='account'){
     await page.getByRole('button',{name:'Delete my account',exact:true}).click()
     const dialog=page.getByRole('alertdialog')
     await expect(dialog).toBeVisible()
     await expect(dialog.getByRole('button',{name:'Delete my account',exact:true})).toBeDisabled()
     await dialog.evaluate(async node=>{await Promise.all(node.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))})
     const confirmation=dialog.locator('#delete-confirm')
     const bounds=await dialog.boundingBox()
     assert.ok(bounds && bounds.x>=16 && bounds.x+bounds.width<=width-16,'Dialog side margins')
     assert.ok((await confirmation.boundingBox())!.height>=44,'Confirmation field touch height')
     await confirmation.fill('delete')
     await expect(dialog.getByRole('button',{name:'Delete my account',exact:true})).toBeDisabled()
     await confirmation.fill('DELETE')
     await expect(dialog.getByRole('button',{name:'Delete my account',exact:true})).toBeEnabled()
     await confirmation.fill('')
     await dialog.getByRole('button',{name:'Cancel',exact:true}).focus()
     await page.keyboard.press('Tab')
     assert.ok(await dialog.evaluate(node=>node.contains(document.activeElement)),'Focus stays in dialog')
     const dialogButtons=await dialog.getByRole('button').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent?.trim(),width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})))
     assert.equal(dialogButtons.length,2,'Both confirmation actions measured')
     if(width<768)for(const button of dialogButtons)assert.ok(button.height>=44&&button.width>=44,`Dialog touch target: ${button.label} ${button.width}x${button.height}`)
     await page.screenshot({path:`../amida/review/settings-delete-dialog-${role}-${width}-20261205.png`,animations:'disabled'})
     await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
     await expect(dialog).not.toBeVisible()
     evidence.push({role,width,tab:'delete-confirmation',dialogButtons,confirmationRequired:true,cancelledWithoutDeletion:true})
    }
    evidence.push({role,width,tab,phase,noOverflow:true,buttons,inputs:await page.locator('input').evaluateAll(nodes=>nodes.map(n=>({id:n.id,height:n.getBoundingClientRect().height,minHeight:getComputedStyle(n).minHeight})))})
   }
  }
  fs.writeFileSync(`../amida/review/implementation-settings-layout-${role}-${process.argv.includes('--after')?'after':'before'}.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
