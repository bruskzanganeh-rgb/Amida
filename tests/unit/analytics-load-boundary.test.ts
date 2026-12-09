import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({user:'old' as string|null,ready:true,mine:false,query:vi.fn()}))
vi.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key}))
vi.mock('next/dynamic',()=>({default:()=>()=>null}))
vi.mock('@/lib/hooks/use-company',()=>({useCompany:()=>({userId:m.user,companyId:m.user,loading:false,error:null,mutate:vi.fn()})}))
vi.mock('@/lib/hooks/use-subscription',()=>({useSubscription:()=>({loading:false,loadError:false,refresh:vi.fn()})}))
vi.mock('@/lib/hooks/use-gig-filter',()=>({useGigFilter:()=>({currentUserId:m.user,shouldFilter:m.mine,loaded:m.ready,loadError:false,retry:vi.fn()})}))
vi.mock('@/lib/hooks/use-base-currency',()=>({useBaseCurrency:()=>({code:'SEK',symbol:'SEK',perDayLabel:'SEK/day'})}))
vi.mock('@/lib/hooks/use-format-locale',()=>({useFormatLocale:()=> 'en-US'}))
vi.mock('@/lib/supabase/client',()=>{
 const client={from:(table:string)=>{const user=m.user,mine=m.mine;const c:any={};for(const key of ['select','neq','eq','in'])c[key]=()=>c;c.order=()=>m.query(table,user,mine);return c}}
 return {createClient:()=>client}
})
import { AnalyticsContent } from '@/components/analytics/analytics-content'
const fixture=(user:string)=>({id:user,date:'2026-01-02',fee:100,fee_base:100,currency:'SEK',total_days:1,project_name:`Gig ${user}`,status:'completed',position_id:null,client:{id:user,name:`Client ${user}`},gig_type:{name:'Concert'},position:null})
const result=(table:string,user:string)=>({data:table==='gigs'?[fixture(user)]:[],error:null})
beforeEach(()=>{m.user='old';m.ready=true;m.mine=false;m.query.mockReset();m.query.mockImplementation(async(table,user)=>result(table,user))})
afterEach(cleanup)
it.each(['gigs','invoices','clients','positions'])('shows %s failure instead of old or zero statistics and retries',async table=>{
 let fail=true;m.query.mockImplementation(async(t,user)=>t===table&&fail?{data:null,error:new Error('offline')}:result(t,user))
 render(createElement(AnalyticsContent));await screen.findByRole('alert')
 expect(screen.queryByText('completedRevenue')).toBeNull()
 fail=false;fireEvent.click(screen.getByRole('button',{name:'retry'}))
 await screen.findByText('Gig old');expect(screen.queryByRole('alert')).toBeNull()
})
it('does not query before preferences are ready',async()=>{
 m.ready=false;const view=render(createElement(AnalyticsContent));expect(m.query).not.toHaveBeenCalled()
 m.ready=true;view.rerender(createElement(AnalyticsContent));await screen.findByText('Gig old')
})
it('rejects a late old-account response and hides data on logout',async()=>{
 let finish!:(value:unknown)=>void;const pending=new Promise(resolve=>{finish=resolve})
 m.query.mockImplementation((table,user)=>user==='old'&&table==='gigs'?pending:Promise.resolve(result(table,user)))
 const view=render(createElement(AnalyticsContent));await waitFor(()=>expect(m.query).toHaveBeenCalled())
 m.user='new';view.rerender(createElement(AnalyticsContent));await screen.findByText('Gig new')
 await act(async()=>{finish(result('gigs','old'));await pending})
 expect(screen.queryByText('Gig old')).toBeNull();expect(screen.getByText('Gig new')).toBeTruthy()
 m.user=null;view.rerender(createElement(AnalyticsContent));expect(screen.queryByText('Gig new')).toBeNull()
})
it('rejects a late All response after changing to Mine',async()=>{
 let finish!:(value:unknown)=>void;const pending=new Promise(resolve=>{finish=resolve})
 m.query.mockImplementation((table,user,mine)=>table==='gigs'&&!mine?pending:Promise.resolve(result(table,'mine')))
 const view=render(createElement(AnalyticsContent));await waitFor(()=>expect(m.query).toHaveBeenCalled())
 m.mine=true;view.rerender(createElement(AnalyticsContent));await screen.findByText('Gig mine')
 await act(async()=>{finish(result('gigs','all'));await pending})
 expect(screen.queryByText('Gig all')).toBeNull()
})

it('keeps the role filter accessible when no role records exist',async()=>{
 render(createElement(AnalyticsContent));await screen.findByText('Gig old')
 expect(screen.getByText('allPositions')).toBeTruthy();expect(screen.getAllByRole('combobox')).toHaveLength(3)
})
