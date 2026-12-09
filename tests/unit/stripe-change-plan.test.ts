import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({retrieve:vi.fn(),update:vi.fn(),preview:vi.fn(),invoice:vi.fn(),events:vi.fn(),schedule:vi.fn(),scheduleRetrieve:vi.fn(),scheduleUpdate:vi.fn(),release:vi.fn(),currentPlan:'pro',save:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:()=>({select(fields:string){this.fields=fields;return this},fields:"",eq(){return this},single:async()=>({data:{stripe_subscription_id:'sub',stripe_customer_id:'cus'}}),async maybeSingle(){return {data:this.fields==='role'?{role:'owner'}:{plan:m.currentPlan}}},is(){return this},order:async()=>({data:[{role:'owner'}]})})})}))
vi.mock('@/lib/stripe',()=>({getStripe:()=>({events:{list:m.events},invoices:{createPreview:m.preview,retrieve:m.invoice},subscriptions:{retrieve:m.retrieve,update:m.update},subscriptionSchedules:{create:m.schedule,retrieve:m.scheduleRetrieve,update:m.scheduleUpdate,release:m.release}}),getPlanFromPriceId:()=> 'pro'}))
vi.mock('@/lib/save-subscription',()=>({saveSubscription:m.save}))
vi.mock('@/lib/rate-limit',()=>({rateLimit:()=>({success:true}),rateLimitResponse:vi.fn()}))
beforeEach(()=>{vi.clearAllMocks();m.currentPlan='pro';vi.stubEnv('STRIPE_PRO_YEARLY_PRICE_ID','price_yearly');vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID','team_price');vi.resetModules();m.retrieve.mockResolvedValue({customer:'cus',status:'active',items:{data:[{id:'item',price:{id:'price_monthly'}}]}});m.update.mockResolvedValue({status:'active',cancel_at_period_end:false,items:{data:[{price:{id:'price_yearly'},current_period_start:100,current_period_end:200}]}})})
async function request(){const {POST}=await import('@/app/api/stripe/change-plan/route');return POST(new Request('http://localhost/api/stripe/change-plan',{method:'POST',body:JSON.stringify({plan:'pro',interval:'yearly'})}))}
it('refuses to modify another Stripe customer subscription',async()=>{m.retrieve.mockResolvedValue({customer:'another',status:'active',items:{data:[{id:'item'}]}});expect((await request()).status).toBe(409);expect(m.update).not.toHaveBeenCalled();expect(m.schedule).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
it.each(['past_due','unpaid','canceled','incomplete','incomplete_expired','paused'])('does not turn a %s subscription into paid app access through plan change',async status=>{m.retrieve.mockResolvedValue({customer:'cus',status,items:{data:[{id:'item'}]}});expect((await request()).status).toBe(409);expect(m.update).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
it('preserves active subscription plan changes',async()=>{expect((await request()).status).toBe(200);expect(m.update).toHaveBeenCalled();expect(m.save).toHaveBeenCalled()})

it.each(['past_due','incomplete','unpaid'])('does not report success when the updated subscription is %s',async status=>{
 m.update.mockResolvedValue({status,cancel_at_period_end:false,items:{data:[{price:{id:'price_yearly'},current_period_start:100,current_period_end:200}]}})
 expect((await request()).status).toBe(409)
 expect(m.save).toHaveBeenCalledWith('user',expect.objectContaining({plan:'free',status:status==='unpaid'?'past_due':status}))
})
it('does not report a pending Stripe update as completed',async()=>{
 m.update.mockResolvedValue({status:'active',pending_update:{expires_at:1000},items:{data:[{price:{id:'price_monthly'}}]}})
 expect((await request()).status).toBe(409)
 expect(m.save).not.toHaveBeenCalled()
})

it('reconciles an already scheduled downgrade after local save failure',async()=>{
 m.currentPlan='team'
 m.retrieve.mockResolvedValue({customer:'cus',status:'active',schedule:'sched',items:{data:[{id:'item',price:{id:'team_price'}}]}})
 m.scheduleRetrieve.mockResolvedValue({status:'active',end_behavior:'release',phases:[{}, {items:[{price:'price_yearly',quantity:1}]}]})
 expect((await request()).status).toBe(200)
 expect(m.schedule).not.toHaveBeenCalled()
 expect(m.save).toHaveBeenCalledWith('user',{pending_plan:'pro'})
})
it('does not overwrite a different existing schedule on retry',async()=>{
 m.currentPlan='team'
 m.retrieve.mockResolvedValue({customer:'cus',status:'active',schedule:'sched',items:{data:[{id:'item',price:{id:'team_price'}}]}})
 m.scheduleRetrieve.mockResolvedValue({status:'active',end_behavior:'release',phases:[{}, {items:[{price:'other_price',quantity:1}]}]})
 expect((await request()).status).toBe(409)
 expect(m.schedule).not.toHaveBeenCalled()
 expect(m.save).not.toHaveBeenCalled()
})

it.each([false,true])('cleans up a new schedule after configuration failure (cleanup fails: %s)',async cleanupFails=>{
 m.currentPlan='team';m.save.mockResolvedValue(undefined)
 m.schedule.mockResolvedValue({id:'new_schedule',phases:[{start_date:100,end_date:200}]})
 m.scheduleRetrieve.mockResolvedValue({status:'active',phases:[{}]})
 m.scheduleUpdate.mockRejectedValue(new Error('configuration failed'))
 if(cleanupFails)m.release.mockRejectedValue(new Error('cleanup failed'));else m.release.mockResolvedValue({})
 const response=await request();expect(response.status).toBe(503)
 expect(m.release).toHaveBeenCalledWith('new_schedule')
 expect(m.save).not.toHaveBeenCalled()
 const result=await response.json();expect(result.error).toContain(cleanupFails?'contact support':'please try again')
})
it('preserves a confirmed downgrade after Stripe saves it but its update response is lost', async () => {
  m.currentPlan = 'team'
  m.schedule.mockResolvedValue({ id:'schedule', phases:[{start_date:100,end_date:200}] })
  m.scheduleUpdate.mockRejectedValue(new Error('Connection interrupted'))
  m.scheduleRetrieve.mockResolvedValue({status:'active',end_behavior:'release',phases:[
    {}, {items:[{price:'price_yearly', quantity:1}]},
  ]})
  expect((await request()).status).toBe(200)
  expect(m.release).not.toHaveBeenCalled()
  expect(m.save).toHaveBeenCalledWith('user',{pending_plan:'pro'})
})

it.each([true,false])('only resumes a shell created for this exact downgrade (owned: %s)', async owned => {
  m.currentPlan = 'team'
  m.scheduleUpdate.mockResolvedValue({})
  m.retrieve.mockResolvedValue({customer:'cus',status:'active',schedule:'existing',
    items:{data:[{id:'item',price:{id:'team_price'},current_period_end:200}]}})
  m.scheduleRetrieve.mockResolvedValue({id:'existing',created:100,status:'active',phases:[
    {start_date:100,end_date:200,items:[{price:'team_price',quantity:1}]},
  ]})
  m.events.mockReturnValue((async function* () {
    yield {type:'subscription_schedule.created',data:{object:{id:'existing'}},
      request:{idempotency_key:owned?'amida-downgrade/sub/price_yearly/example':'unrelated'}}
  })())
  expect((await request()).status).toBe(owned ? 200 : 409)
  expect(m.scheduleUpdate).toHaveBeenCalledTimes(owned ? 1 : 0)
  expect(m.schedule).not.toHaveBeenCalled()
  expect(m.release).not.toHaveBeenCalled()
})

it('keeps a successfully configured schedule when only the local save fails',async()=>{
 m.currentPlan='team'
 m.schedule.mockResolvedValue({id:'new_schedule',phases:[{start_date:100,end_date:200}]})
 m.scheduleUpdate.mockResolvedValue({});m.save.mockRejectedValue(new Error('local write failed'))
 expect((await request()).status).toBe(500)
 expect(m.release).not.toHaveBeenCalled()
})

async function business(body:object){const {POST}=await import('@/app/api/stripe/change-plan/route');return POST(new Request('http://localhost/api/stripe/change-plan',{method:'POST',body:JSON.stringify({plan:'team',interval:'monthly',...body})}))}
it('previews Business cost without modifying or saving the subscription',async()=>{
 m.preview.mockResolvedValue({amount_due:5000,currency:'sek'});
 const response=await business({preview:true});expect(response.status).toBe(200);expect((await response.json()).quote.amount).toBe(5000);expect(m.update).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()
})
it('charges confirmed Business upgrade immediately and keeps pending payment separate',async()=>{
 m.preview.mockResolvedValue({amount_due:5000,currency:'sek'});m.update.mockResolvedValue({pending_update:{expires_at:1000},latest_invoice:{hosted_invoice_url:'https://invoice.stripe.com/test'}});
 const response=await business({quote:{date:Math.floor(Date.now()/1000),amount:5000,currency:'sek',sourcePrice:'price_monthly'}});expect(response.status).toBe(200);expect((await response.json()).paymentPending).toBe(true);expect(m.update).toHaveBeenCalledWith('sub',expect.objectContaining({proration_behavior:'always_invoice',payment_behavior:'pending_if_incomplete'}),expect.any(Object));expect(m.save).not.toHaveBeenCalled()
})
it('asks for a new confirmation if the cost changes',async()=>{
 m.preview.mockResolvedValue({amount_due:5100,currency:'sek'});const response=await business({quote:{date:Math.floor(Date.now()/1000),amount:5000,currency:'sek',sourcePrice:'price_monthly'}});expect(response.status).toBe(409);expect(m.update).not.toHaveBeenCalled()
})

it('requires a Max-specific quote when upgrading a current Business owner', async () => {
  vi.stubEnv('STRIPE_TEAM_MAX_MONTHLY_PRICE_ID', 'price_max')
  m.currentPlan = 'team'
  m.preview.mockResolvedValue({amount_due: 12000, currency: 'sek'})
  const result = await business({plan: 'team-max', preview: true})
  expect(result.status).toBe(200)
  const {quote} = await result.json()
  expect(quote.targetPrice).toBe('price_max')
  expect(m.update).not.toHaveBeenCalled()
  const wrongQuote = await business({plan: 'team-max', quote: {...quote, targetPrice: 'other'}})
  expect(wrongQuote.status).toBe(409)
  expect(m.update).not.toHaveBeenCalled()
  m.update.mockResolvedValue({pending_update: {}, latest_invoice: {hosted_invoice_url:'https://invoice.stripe.com/test'}})
  const pending = await business({plan: 'team-max', quote})
  expect((await pending.json()).paymentPending).toBe(true)
  expect(m.save).not.toHaveBeenCalled()
})
