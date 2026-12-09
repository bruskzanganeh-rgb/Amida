import {createElement} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({user:'owner-a',fetch:vi.fn(),error:vi.fn()}))
vi.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key}))
vi.mock('sonner',()=>({toast:{error:m.error,success:vi.fn()}}))
vi.mock('@/lib/hooks/use-company',()=>({useCompany:()=>({userId:m.user,companyId:'company',company:{gig_visibility:'shared'},isOwner:true,members:[],mutate:vi.fn(),loading:false,error:null})}))
vi.mock('@/lib/hooks/use-subscription',()=>({useSubscription:()=>({isTeam:true,loading:false,loadError:false})}))
vi.mock('@/lib/hooks/use-gig-filter',()=>({useGigFilter:()=>({loaded:true,loadError:false,showOnlyMine:false})}))
vi.mock('@/lib/supabase/client',()=>{
 const client={from:()=>{const q:any={};for(const k of ['select','eq','is'])q[k]=()=>q;q.order=async()=>({data:[],error:null});return q}}
 return {createClient:()=>client}
})
import {TeamSettings} from '@/components/settings/team-settings'
const response=()=>new Response(JSON.stringify({id:'invite-id',url:'https://example.invalid/?invite=TEST',emailSent:false}))
beforeEach(()=>{m.user='owner-a';m.fetch.mockReset();m.error.mockReset();vi.stubGlobal('fetch',m.fetch)})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('shows a confirmed invitation and hides it on account change in the same company',async()=>{
 m.fetch.mockResolvedValue(response());const view=render(createElement(TeamSettings));fireEvent.click(screen.getByRole('button',{name:'createInvite'}))
 await screen.findByDisplayValue('https://example.invalid/?invite=TEST')
 m.user='owner-b';await act(async()=>{view.rerender(createElement(TeamSettings))});expect(screen.queryByDisplayValue('https://example.invalid/?invite=TEST')).toBeNull()
})
it.each([false,true])('rejects late invitation response after account switch, return to old account=%s',async returnToOld=>{
 let finish!:(r:Response)=>void;const pending=new Promise<Response>(resolve=>{finish=resolve});m.fetch.mockReturnValue(pending)
 const view=render(createElement(TeamSettings));fireEvent.click(screen.getByRole('button',{name:'createInvite'}));await waitFor(()=>expect(m.fetch).toHaveBeenCalledTimes(1))
 m.user='owner-b';view.rerender(createElement(TeamSettings))
 if(returnToOld){m.user='owner-a';view.rerender(createElement(TeamSettings))}
 await act(async()=>{finish(response());await pending})
 expect(screen.queryByDisplayValue('https://example.invalid/?invite=TEST')).toBeNull()
})
it('does not submit twice while creation is pending',async()=>{
 let finish!:(r:Response)=>void;const pending=new Promise<Response>(resolve=>{finish=resolve});m.fetch.mockReturnValue(pending)
 render(createElement(TeamSettings));const button=screen.getByRole('button',{name:'createInvite'});fireEvent.click(button);fireEvent.click(button)
 expect(m.fetch).toHaveBeenCalledTimes(1);await act(async()=>{finish(response());await pending})
})
it('rejects a link without the identity needed to revoke it',async()=>{
 m.fetch.mockResolvedValue(new Response(JSON.stringify({url:'https://example.invalid/?invite=TEST'})))
 render(createElement(TeamSettings));fireEvent.click(screen.getByRole('button',{name:'createInvite'}));await waitFor(()=>expect(m.error).toHaveBeenCalledWith('inviteError'))
 expect(screen.queryByDisplayValue('https://example.invalid/?invite=TEST')).toBeNull()
})

it('keeps a newly typed email when an older create request finishes',async()=>{
 let finish!:(r:Response)=>void;const pending=new Promise<Response>(resolve=>{finish=resolve});m.fetch.mockReturnValue(pending)
 render(createElement(TeamSettings));const input=screen.getByPlaceholderText('emailOptional')
 fireEvent.change(input,{target:{value:'first@example.invalid'}});fireEvent.click(screen.getByRole('button',{name:'createInvite'}))
 fireEvent.change(input,{target:{value:'next@example.invalid'}})
 await act(async()=>{finish(response());await pending})
 expect((input as HTMLInputElement).value).toBe('next@example.invalid')
})
