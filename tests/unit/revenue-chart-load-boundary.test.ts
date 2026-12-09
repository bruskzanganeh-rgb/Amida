import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({user:'old' as string|null,ready:true,mine:false,query:vi.fn()}))
vi.mock('next-intl',()=>({useTranslations:()=>Object.assign((key:string)=>key,{raw:()=>['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']})}))
vi.mock('framer-motion',()=>({useReducedMotion:()=>true}))
vi.mock('@/lib/hooks/use-company',()=>({useCompany:()=>({userId:m.user,companyId:m.user,loading:false,error:null,mutate:vi.fn()})}))
vi.mock('@/lib/hooks/use-subscription',()=>({useSubscription:()=>({loading:false,loadError:false,refresh:vi.fn()})}))
vi.mock('@/lib/hooks/use-gig-filter',()=>({useGigFilter:()=>({currentUserId:m.user,shouldFilter:m.mine,loaded:m.ready,loadError:false,retry:vi.fn()})}))
vi.mock('@/lib/hooks/use-base-currency',()=>({useBaseCurrency:()=>({code:'SEK',symbol:'SEK'})}))
vi.mock('@/lib/hooks/use-format-locale',()=>({useFormatLocale:()=> 'en-US'}))
vi.mock('recharts',()=>({ResponsiveContainer:({children}:{children:ReactNode})=>children,ComposedChart:({data,children}:{data:unknown,children:ReactNode})=>createElement('section',{},createElement('div',{'data-testid':'chart'},JSON.stringify(data)),children),BarChart:({data}:{data:unknown})=>createElement('div',{'data-testid':'compare-chart'},JSON.stringify(data)),Bar:()=>null,Line:()=>createElement('span',{'data-testid':'running-line'}),XAxis:()=>null,YAxis:()=>null,CartesianGrid:()=>null,Tooltip:()=>null,Legend:()=>null}))
vi.mock('@/lib/supabase/client',()=>{
 const client={from:(table:string)=>{const user=m.user,mine=m.mine;let selection='';const filters:unknown[]=[];const c:any={};c.select=(s:string)=>{selection=s;return c};for(const key of ['eq','in','is','order'])c[key]=(...args:unknown[])=>{filters.push([key,...args]);return c};c.then=(resolve:any,reject:any)=>Promise.resolve(m.query(table,user,mine,selection,filters)).then(resolve,reject);return c}}
 return {createClient:()=>client}
})
import { RevenueChart } from '@/components/dashboard/revenue-chart'
const result=(table:string,amount=100)=>({data:table==='invoices'?[{invoice_date:'2026-01-02'}]:table==='gig_dates'?[{date:'2026-01-02',gig:{user_id:m.user}}]:[{date:'2026-01-02',start_date:'2026-01-02',fee:amount,fee_base:amount,currency:'SEK',total_days:1,gig_dates:[{date:'2026-01-02'}]}],error:null})
beforeEach(()=>{m.user='old';m.ready=true;m.mine=false;m.query.mockReset();m.query.mockImplementation(async(table)=>result(table))})
afterEach(cleanup)
it.each(['invoices','gig_dates','gigs'])('%s read failure shows error instead of zero and retry recovers',async table=>{
 let fail=true;m.query.mockImplementation(async(t)=>t===table&&fail?{data:null,error:new Error('offline')}:result(t))
 render(createElement(RevenueChart,{year:'2026'}));await screen.findByRole('alert');expect(screen.queryByTestId('chart')).toBeNull()
 fail=false;fireEvent.click(screen.getByRole('button',{name:'chartRetry'}));await screen.findByTestId('chart');expect(screen.queryByRole('alert')).toBeNull()
})
it('waits for account/filter readiness and scopes data to company',async()=>{
 m.ready=false;const view=render(createElement(RevenueChart,{year:'2026'}));expect(m.query).not.toHaveBeenCalled()
 m.ready=true;view.rerender(createElement(RevenueChart,{year:'2026'}));await screen.findByTestId('chart')
 for(const [table,,,,filters]of m.query.mock.calls)expect(filters).toContainEqual(['eq',table==='gig_dates'?'gig.company_id':'company_id','old'])
})
it('late old account and logout cannot retain a previous chart',async()=>{
 let finish!:(value:unknown)=>void;const pending=new Promise(resolve=>{finish=resolve})
 m.query.mockImplementation((table,user)=>table==='gigs'&&user==='old'?pending:Promise.resolve(result(table,900)))
 const view=render(createElement(RevenueChart,{year:'2026'}));await waitFor(()=>expect(m.query).toHaveBeenCalled())
 m.user='new';view.rerender(createElement(RevenueChart,{year:'2026'}));await screen.findByText('900 SEK')
 await act(async()=>{finish(result('gigs',100));await pending})
 expect(screen.queryByText('100 SEK')).toBeNull();expect(screen.getByText('900 SEK')).toBeTruthy()
 m.user=null;view.rerender(createElement(RevenueChart,{year:'2026'}));expect(screen.queryByTestId('chart')).toBeNull()
})
it('late previous client response cannot replace the selected client',async()=>{
 let finish!:(value:unknown)=>void;const pending=new Promise(resolve=>{finish=resolve})
 m.query.mockImplementation((table,_u,_m,_s,filters)=>table==='gigs'&&filters.some((f:string[])=>f[1]==='client_id'&&f[2]==='old-client')?pending:Promise.resolve(result(table,700)))
 const view=render(createElement(RevenueChart,{year:'2026',clientId:'old-client'}));await waitFor(()=>expect(m.query).toHaveBeenCalled())
 view.rerender(createElement(RevenueChart,{year:'2026',clientId:'new-client'}));await screen.findByText('700 SEK')
 await act(async()=>{finish(result('gigs',100));await pending});expect(screen.queryByText('100 SEK')).toBeNull()
})
it('workday read errors also fail explicitly',async()=>{
 render(createElement(RevenueChart,{year:'2026'}));await screen.findByTestId('chart')
 m.query.mockImplementation(async(table,_u,_m,selection)=>selection.includes('total_days')?{data:null,error:new Error('offline')}:result(table))
 fireEvent.click(screen.getByRole('button',{name:'worked'}));await screen.findByRole('alert');expect(screen.queryByTestId('chart')).toBeNull()
})

it.each(['2026','all'])('preserves fractional fees in %s rather than rounding each gig',async year=>{
 m.query.mockImplementation(async table=>table==='gigs'?{data:[...result(table,100.49).data,...result(table,100.49).data],error:null}:result(table))
 render(createElement(RevenueChart,{year}));const chart=await screen.findByTestId('chart')
 const rows=JSON.parse(chart.textContent!);expect(rows[0].revenue).toBeCloseTo(200.98,8);expect(rows.at(-1).cumulative).toBeCloseTo(200.98,8)
})
it.each(['2026','all'])('preserves allocated workday fractions in %s totals',async year=>{
 m.query.mockImplementation(async table=>table==='gigs'?{data:[{...result(table,100).data[0],total_days:3,gig_dates:[{date:'2026-01-02'},{date:'2026-02-02'},{date:'2026-03-02'}]}],error:null}:result(table))
 render(createElement(RevenueChart,{year}));await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'worked'}))
 await waitFor(()=>{const rows=JSON.parse(screen.getByTestId('chart').textContent!);expect(rows[0].revenue).toBeCloseTo(100/3,8);expect(rows.reduce((sum:number,row:{revenue:number})=>sum+row.revenue,0)).toBeCloseTo(100,8);expect(rows.at(-1).cumulative).toBeCloseTo(100,8)})
})

it('year comparison retains the same fractional monthly amounts as the timeline',async()=>{
 m.query.mockImplementation(async table=>table==='gigs'?{data:[{...result(table,100.49).data[0],date:'2025-01-02',start_date:'2025-01-02'},...result(table,200.98).data],error:null}:result(table))
 render(createElement(RevenueChart,{year:'all'}));await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'compare'}))
 const rows=JSON.parse((await screen.findByTestId('compare-chart')).textContent!);expect(rows[0]['2025']).toBeCloseTo(100.49,8);expect(rows[0]['2026']).toBeCloseTo(200.98,8)
})
it('work across New Year is allocated to each selected year and conserved across all years',async()=>{
 m.query.mockImplementation(async table=>table==='gigs'?{data:[{...result(table,200.98).data[0],date:'2025-12-31',start_date:'2025-12-31',total_days:2,gig_dates:[{date:'2025-12-31'},{date:'2026-01-01'}]}],error:null}:result(table))
 const view=render(createElement(RevenueChart,{year:'2025'}));await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'worked'}))
 await waitFor(()=>expect(JSON.parse(screen.getByTestId('chart').textContent!)[11].revenue).toBeCloseTo(100.49,8))
 view.rerender(createElement(RevenueChart,{year:'2026'}));await waitFor(()=>expect(JSON.parse(screen.getByTestId('chart').textContent!)[0].revenue).toBeCloseTo(100.49,8))
 view.rerender(createElement(RevenueChart,{year:'all'}));await waitFor(()=>expect(JSON.parse(screen.getByTestId('chart').textContent!).at(-1).cumulative).toBeCloseTo(200.98,8))
 fireEvent.click(screen.getByRole('button',{name:'compare'}));const rows=JSON.parse((await screen.findByTestId('compare-chart')).textContent!);expect(rows[11]['2025']).toBeCloseTo(100.49,8);expect(rows[0]['2026']).toBeCloseTo(100.49,8)
})

it('running total toggles only the line and preserves its setting across comparison',async()=>{
 render(createElement(RevenueChart,{year:'all'}));const chart=await screen.findByTestId('chart');const data=chart.textContent
 expect(screen.getByTestId('running-line')).toBeTruthy();fireEvent.click(screen.getByRole('checkbox',{name:'runningTotal'}))
 expect(screen.queryByTestId('running-line')).toBeNull();expect(screen.getByTestId('chart').textContent).toBe(data)
 fireEvent.click(screen.getByRole('button',{name:'compare'}));expect(screen.queryByRole('checkbox',{name:'runningTotal'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'timeline'}));expect(screen.queryByTestId('running-line')).toBeNull()
 fireEvent.click(screen.getByRole('checkbox',{name:'runningTotal'}));expect(screen.getByTestId('running-line')).toBeTruthy()
})

it('empty all-years data has a compact message without a misleading empty plot',async()=>{
 m.query.mockImplementation(async()=>({data:[],error:null}))
 render(createElement(RevenueChart,{year:'all'}));await screen.findByText('chartEmpty');expect(screen.queryByTestId('chart')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'compare'}));expect(screen.getByRole('button',{name:'compare'}).getAttribute('aria-pressed')).toBe('true');expect(screen.getByText('chartEmpty')).toBeTruthy();expect(screen.queryByRole('checkbox')).toBeNull()
})
