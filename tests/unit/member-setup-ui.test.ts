import {createElement} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({update:vi.fn(),fetch:vi.fn()}))
vi.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key}))
vi.mock('sonner',()=>({toast:{success:vi.fn()}}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'member'}},error:null}),updateUser:m.update}})}))
import SetupMemberPage from '@/app/setup-member/page'
beforeEach(()=>{m.update.mockReset();m.fetch.mockReset();vi.stubGlobal('fetch',m.fetch)})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
function password(){fireEvent.change(screen.getByLabelText('newPassword'),{target:{value:'TEST-only-123'}});fireEvent.change(screen.getByLabelText('confirmPassword'),{target:{value:'TEST-only-123'}});fireEvent.click(screen.getByRole('button',{name:'setPassword'}))}
it.each(['missing','wrong','error','throw'])('retains password step and releases retry on %s response',async mode=>{
 if(mode==='throw')m.update.mockRejectedValue(new Error('offline'))
 else m.update.mockResolvedValue({data:{user:mode==='missing'?null:{id:mode==='wrong'?'another':'member'}},error:mode==='error'?new Error('failed'):null})
 render(createElement(SetupMemberPage));password();await screen.findByRole('alert')
 expect((screen.getByLabelText('newPassword') as HTMLInputElement).value).toBe('TEST-only-123')
 expect((screen.getByRole('button',{name:'setPassword'}) as HTMLButtonElement).disabled).toBe(false)
 expect(screen.queryByLabelText('fullName')).toBeNull()
})
it.each(['throw','null','failure'])('keeps entered details and permits retry when setup returns %s',async mode=>{
 m.update.mockResolvedValue({data:{user:{id:'member'}},error:null})
 if(mode==='throw')m.fetch.mockRejectedValue(new Error('offline'))
 else m.fetch.mockResolvedValue(new Response(mode==='null'?'null':'{"ok":true}',{status:mode==='failure'?500:200}))
 render(createElement(SetupMemberPage));password();await screen.findByLabelText('fullName')
 fireEvent.change(screen.getByLabelText('fullName'),{target:{value:'Test musician'}})
 fireEvent.change(screen.getByLabelText('phone'),{target:{value:'123'}})
 fireEvent.click(screen.getByRole('button',{name:'completeSetup'}));await screen.findByRole('alert')
 await waitFor(()=>expect((screen.getByRole('button',{name:'completeSetup'}) as HTMLButtonElement).disabled).toBe(false))
 expect((screen.getByLabelText('fullName') as HTMLInputElement).value).toBe('Test musician')
 expect((screen.getByLabelText('phone') as HTMLInputElement).value).toBe('123')
})
