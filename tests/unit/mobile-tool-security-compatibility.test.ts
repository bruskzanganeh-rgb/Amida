// @vitest-environment node
import { expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
const require=createRequire(import.meta.url)
const cliRoot=dirname(require.resolve('@capacitor/cli/package.json'))
const cliRequire=createRequire(join(cliRoot,'dist/util/template.js'))
const { extractTemplate }=cliRequire('./template.js')
const { rimraf }=cliRequire('rimraf')

it('extracts every shipped mobile template through the real Capacitor CLI helper',async()=>{
 const root=mkdtempSync(join(tmpdir(),'amida-mobile-templates-'))
 try {
  const templates=readdirSync(join(cliRoot,'assets')).filter(n=>n.endsWith('.tar.gz'))
  expect(templates.length).toBeGreaterThanOrEqual(5)
  for(const name of templates){
   const target=join(root,name.slice(0,-7));await extractTemplate(join(cliRoot,'assets',name),target)
   expect(readdirSync(target).length).toBeGreaterThan(0)
  }
 } finally {rmSync(root,{recursive:true,force:true})}
})
it('supports direct and glob cleanup without deleting files outside the selected paths',async()=>{
 const root=mkdtempSync(join(tmpdir(),'amida-mobile-cleanup-'))
 try {
  for(const name of ['App.xcarchive','build','keep']){mkdirSync(join(root,name));writeFileSync(join(root,name,'test.txt'),'test')}
  expect(rimraf.sync(join(root,'App.xcarchive'))).toBe(true)
  expect(existsSync(join(root,'App.xcarchive'))).toBe(false)
  await rimraf(join(root,'buil*'),{glob:true})
  expect(existsSync(join(root,'build'))).toBe(false)
  expect(existsSync(join(root,'keep/test.txt'))).toBe(true)
 } finally {rmSync(root,{recursive:true,force:true})}
})
