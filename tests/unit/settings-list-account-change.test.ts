import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { SWRConfig } from 'swr'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({user:'old' as string|null,query:vi.fn()}))
vi.mock('@/lib/hooks/use-company',()=>({useCompany:()=>({userId:m.user,companyId:m.user})}))
vi.mock('next-intl',()=>({useLocale:()=> 'en',useTranslations:()=> (key:string)=>key}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({from:(table:string)=>({select(){return this},order:()=>m.query(table,m.user)})})}))
import Positions from '@/components/settings/positions-content'
import Types from '@/components/settings/gig-types-content'
import { ApiKeysSettings } from '@/components/settings/api-keys-settings'
const components=[['roles',Positions],['types',Types],['keys',ApiKeysSettings]] as const
const fixture=(name:string)=>({id:name,name,name_en:name,sort_order:1,vat_rate:0,color:'#123456',is_default:false,default_description:null,scopes:['read:gigs'],key_prefix:'TEST',created_at:'2026-12-04T00:00:00Z',last_used_at:null,is_active:true})
const wrapper=({children}:{children:ReactNode})=>createElement(SWRConfig,{value:{provider:()=>new Map(),shouldRetryOnError:false,dedupingInterval:0}},children)
beforeEach(()=>{m.user='old';m.query.mockReset()})
afterEach(()=>cleanup())
for(const [name,Component] of components){
 it(`${name}: late old-account data cannot replace new-account data`,async()=>{
  let finish!:(value:unknown)=>void
  const pending=new Promise(resolve=>{finish=resolve})
  m.query.mockImplementation((_table,user)=>user==='old'?pending:Promise.resolve({data:[fixture('Current account')],error:null}))
  const view=render(createElement(Component),{wrapper})
  await waitFor(()=>expect(m.query).toHaveBeenCalled())
  m.user='new';view.rerender(createElement(Component))
  await screen.findByText('Current account')
  await act(async()=>{finish({data:[fixture('Previous account')],error:null});await pending})
  expect(screen.queryByText('Previous account')).toBeNull()
  expect(screen.getByText('Current account')).toBeTruthy()
  m.user=null;view.rerender(createElement(Component))
  expect(screen.queryByText('Current account')).toBeNull()
 })
 it(`${name}: read failure has an explicit retry and recovers`,async()=>{
  m.query.mockResolvedValueOnce({data:null,error:new Error('TEST offline')}).mockResolvedValue({data:[fixture('Recovered item')],error:null})
  render(createElement(Component),{wrapper})
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button',{name:name==='keys'?'Try again':'retry'}))
  await screen.findByText('Recovered item')
  expect(screen.queryByRole('alert')).toBeNull()
 })
}
