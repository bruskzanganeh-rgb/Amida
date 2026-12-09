import {beforeEach, expect, it, vi} from 'vitest'
const m=vi.hoisted(()=>({row:{stripe_subscription_id:'sub',stripe_customer_id:'cus',pending_plan:'pro'},error:null as unknown,userId:'user' as string|null,rate:vi.fn(),retrieve:vi.fn(),release:vi.fn(),save:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:m.userId?{id:m.userId}:null}})},from:()=>({select(){return this},eq(){return this},single:async()=>({data:m.row,error:m.error})})})}))
vi.mock('@/lib/stripe',()=>({getStripe:()=>({subscriptions:{retrieve:m.retrieve},subscriptionSchedules:{release:m.release}})}))
vi.mock('@/lib/save-subscription',()=>({saveSubscription:m.save}))
vi.mock('@/lib/rate-limit',()=>({rateLimit:m.rate,rateLimitResponse:vi.fn()}))
import {POST} from '@/app/api/stripe/cancel-downgrade/route'
beforeEach(()=>{vi.clearAllMocks();m.error=null;m.userId='user';m.rate.mockReturnValue({success:true});m.retrieve.mockResolvedValue({customer:'cus',schedule:'schedule'});m.release.mockResolvedValue({});m.save.mockResolvedValue(undefined)})
it('reports read failures without mutating Stripe',async()=>{m.error={message:'database unavailable'};expect((await POST()).status).toBe(503);expect(m.retrieve).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
it('refuses another customer subscription before releasing its schedule',async()=>{m.retrieve.mockResolvedValue({customer:'another',schedule:'schedule'});expect((await POST()).status).toBe(409);expect(m.release).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
it('recovers local pending state when Stripe already released the schedule',async()=>{m.retrieve.mockResolvedValue({customer:'cus',schedule:null});expect((await POST()).status).toBe(200);expect(m.release).not.toHaveBeenCalled();expect(m.save).toHaveBeenCalledWith('user',{pending_plan:null})})
it('does not report success when saving cleared pending state fails',async()=>{m.save.mockRejectedValue(new Error('save failed'));expect((await POST()).status).toBe(500)})

it('uses separate attempt limits for different authenticated users',async()=>{
 await POST();m.userId='another-user';await POST()
 expect(m.rate.mock.calls.map(c=>c[0])).toEqual(['cancel-downgrade:user','cancel-downgrade:another-user'])
})
it('unauthenticated requests do not consume a customer attempt limit',async()=>{
 m.userId=null;expect((await POST()).status).toBe(401);expect(m.rate).not.toHaveBeenCalled()
})
