import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({user:vi.fn(),transaction:vi.fn(),current:vi.fn(),notification:vi.fn(),renewal:vi.fn(),rpc:vi.fn(),lookup:vi.fn(),account:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:m.user}})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({auth:{admin:{getUserById:m.account}},rpc:m.rpc,from:()=>({select:()=>({eq:()=>({maybeSingle:m.lookup})})})})}))
vi.mock('@/lib/apple-iap-verification',()=>({verifiedAppleTransaction:m.transaction,verifiedAppleSubscription:m.current,appleVerifier:()=>({verifyAndDecodeNotification:m.notification,verifyAndDecodeTransaction:m.transaction,verifyAndDecodeRenewalInfo:m.renewal})}))
import {POST as validate} from '@/app/api/iap/validate/route'
import {POST as webhook} from '@/app/api/iap/webhook/route'
const user='a1900000-0000-4000-8000-000000000001'
const transaction=()=>({transactionId:'123',originalTransactionId:'100',productId:'amida_pro_monthly',appAccountToken:user,purchaseDate:Date.now()-10000,expiresDate:Date.now()+100000,signedDate:Date.now()})
const request=(body:unknown)=>new Request('http://localhost/api/iap/test',{method:'POST',body:JSON.stringify(body)})
beforeEach(()=>{
 vi.clearAllMocks();m.account.mockResolvedValue({data:{user:{id:user}},error:null});m.user.mockResolvedValue({data:{user:{id:user}},error:null});m.transaction.mockResolvedValue(transaction());
 m.rpc.mockResolvedValue({data:{applied:true,stale:false},error:null});
 m.current.mockImplementation(async()=>({status:1,transaction:await m.transaction(),renewal:null}));
 m.notification.mockResolvedValue({notificationType:'DID_RENEW',signedDate:Date.now(),data:{signedTransactionInfo:'signed-transaction'}})
})
it('persists only verified identity and dates through the atomic function',async()=>{
 const t=transaction();m.transaction.mockResolvedValue(t)
 const response=await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))
 expect(response.status).toBe(200)
 expect(m.rpc).toHaveBeenCalledWith('apply_verified_apple_subscription',expect.objectContaining({p_user_id:user,p_original_id:'100',p_signed_at:t.signedDate,p_patch:expect.objectContaining({plan:'pro',current_period_start:new Date(t.purchaseDate).toISOString()})}))
})
it.each([{appAccountToken:'another'},{appAccountToken:''},{productId:'amida_team_monthly'},{transactionId:'456'},{expiresDate:undefined},{revocationDate:1},{signedDate:undefined},{purchaseDate:undefined}])('rejects invalid entitlement %j before writing',async patch=>{
 m.transaction.mockResolvedValue({...transaction(),...patch})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(400)
 expect(m.rpc).not.toHaveBeenCalled()
})
it.each([null,undefined])('requires atomic existing binding for a tokenless purchase: %s',async token=>{
 m.transaction.mockResolvedValue({...transaction(),appAccountToken:token})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(200)
 expect(m.rpc).toHaveBeenCalledWith('restore_verified_apple_subscription',expect.objectContaining({p_user_id:user,p_original_id:'100'}))
})
it('does not claim an unknown legacy purchase',async()=>{
 m.transaction.mockResolvedValue({...transaction(),appAccountToken:undefined})
 m.rpc.mockResolvedValue({data:null,error:{code:'P0002'}})
 const response=await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))
 expect(response.status).toBe(409);expect((await response.json()).code).toBe('legacy_purchase_not_linked')
 expect(m.rpc).toHaveBeenCalledTimes(1)
})
it('does not confirm a stale purchase as the current plan',async()=>{
 m.rpc.mockResolvedValue({data:{applied:false,stale:true},error:null})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(409)
})
it('does not grant a plan after failed signature verification',async()=>{
 m.transaction.mockRejectedValue(new Error('Invalid signature'))
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(500)
 expect(m.rpc).not.toHaveBeenCalled()
})
it('does not read or write a forged notification',async()=>{
 m.notification.mockRejectedValue(new Error('Invalid signature'))
 expect((await webhook(request({signedPayload:'forged'}))).status).toBe(500)
 expect(m.transaction).not.toHaveBeenCalled();expect(m.rpc).not.toHaveBeenCalled()
})
it('does not write a forged inner transaction',async()=>{
 m.transaction.mockRejectedValue(new Error('Invalid signature'))
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500)
 expect(m.rpc).not.toHaveBeenCalled()
})
it('uses the verified event time and original purchase for renewal',async()=>{
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc).toHaveBeenCalledWith('apply_verified_apple_subscription',expect.objectContaining({p_user_id:user,p_original_id:'100',p_patch:expect.objectContaining({plan:'pro'})}))
})
it('does not change current plan when auto renewal is re-enabled for a different product',async()=>{
 m.notification.mockResolvedValue({notificationType:'DID_CHANGE_RENEWAL_STATUS',subtype:'AUTO_RENEW_ENABLED',signedDate:Date.now(),data:{signedTransactionInfo:'t',signedRenewalInfo:'r'}})
 m.renewal.mockResolvedValue({originalTransactionId:'100',autoRenewProductId:'amida_team_monthly'})
 m.current.mockResolvedValue({status:1,transaction:transaction(),renewal:{originalTransactionId:'100',autoRenewStatus:1,autoRenewProductId:'amida_team_monthly'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'pro',cancel_at_period_end:false,pending_plan:'team'})
})
it('rejects mismatched renewal identity',async()=>{
 m.notification.mockResolvedValue({notificationType:'DID_RENEW',signedDate:Date.now(),data:{signedTransactionInfo:'t',signedRenewalInfo:'r'}})
 m.renewal.mockResolvedValue({originalTransactionId:'another'})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})
it('returns retryable failure after database rejection',async()=>{
 m.rpc.mockResolvedValue({data:null,error:{message:'conflict'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500)
})
it.each([{expiresDate:1},{revocationDate:1}])('does not activate an invalid renewal %j',async patch=>{
 m.transaction.mockResolvedValue({...transaction(),...patch})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})

it('requires authentication before contacting Apple',async()=>{
 m.user.mockResolvedValue({data:{user:null},error:null})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(401)
 expect(m.transaction).not.toHaveBeenCalled();expect(m.rpc).not.toHaveBeenCalled()
})
it.each([{transactionId:'123'},{transactionId:'123',productId:'unknown'},{transactionId:'bad',productId:'amida_pro_monthly'}])('rejects invalid purchase request %j',async body=>{
 expect((await validate(request(body))).status).toBe(400);expect(m.transaction).not.toHaveBeenCalled()
})
it('handles malformed JSON without mutation',async()=>{
 expect((await validate(new Request('http://localhost',{method:'POST',body:'invalid'}))).status).toBe(500)
 expect(m.rpc).not.toHaveBeenCalled()
})
it.each(['amida_team_monthly','amida_team_yearly'])('maps verified Business product %s',async productId=>{
 m.transaction.mockResolvedValue({...transaction(),productId})
 expect((await validate(request({transactionId:'123',productId}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch.plan).toBe('team')
})
it('rejects a missing notification payload',async()=>{
 expect((await webhook(request({}))).status).toBe(400);expect(m.notification).not.toHaveBeenCalled()
})
it.each([['EXPIRED','canceled'],['DID_FAIL_TO_RENEW','past_due']])('preserves verified %s lifecycle handling',async(type,status)=>{
 m.notification.mockResolvedValue({notificationType:type,signedDate:Date.now(),data:{signedTransactionInfo:'t'}})
 m.current.mockResolvedValue({status:type==='EXPIRED'?2:3,transaction:transaction(),renewal:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch.status).toBe(status)
})
it('uses existing original transaction binding for a verified legacy notification',async()=>{
 m.transaction.mockResolvedValue({...transaction(),appAccountToken:undefined});m.lookup.mockResolvedValue({data:{user_id:user},error:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_user_id).toBe(user)
})
it('does not create an account binding for an unknown legacy transaction',async()=>{
 m.transaction.mockResolvedValue({...transaction(),appAccountToken:undefined});m.lookup.mockResolvedValue({data:null,error:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200);expect(m.rpc).not.toHaveBeenCalled()
})
it('does not acknowledge a failed account lookup as handled',async()=>{
 m.transaction.mockResolvedValue({...transaction(),appAccountToken:undefined});m.lookup.mockResolvedValue({data:null,error:{message:'unavailable'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})

it.each([2,3,4,5])('does not activate a signed historical transaction when current Apple status is %s',async status=>{
 m.current.mockResolvedValue({status,transaction:transaction(),renewal:null})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(409)
 expect(m.rpc).not.toHaveBeenCalled()
})
it('stops activation when current status cannot be fetched',async()=>{
 m.current.mockRejectedValue(new Error('Apple unavailable'))
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(500)
 expect(m.rpc).not.toHaveBeenCalled()
})
it('uses the verified current product and preserves disabled auto renewal on restore',async()=>{
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),productId:'amida_team_yearly'},renewal:{originalTransactionId:'100',autoRenewStatus:0,autoRenewProductId:'amida_pro_monthly'}})
 const response=await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))
 expect(response.status).toBe(200);expect((await response.json()).plan).toBe('team')
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'team',apple_product_id:'amida_team_yearly',cancel_at_period_end:true,pending_plan:'pro'})
})
it('rejects a current transaction belonging to a different account',async()=>{
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),appAccountToken:'someone-else'},renewal:null})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(409)
 expect(m.rpc).not.toHaveBeenCalled()
})
it.each([{revocationDate:1},{expiresDate:1},{productId:'unknown'}])('rejects contradictory active status with invalid current entitlement: %j',async patch=>{
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),...patch},renewal:null})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(409)
 expect(m.rpc).not.toHaveBeenCalled()
})

it.each(['REFUND','REVOKE'])('preserves a later active purchase after delayed %s',async type=>{
 m.notification.mockResolvedValue({notificationType:type,signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),transactionId:'999',productId:'amida_team_yearly'},renewal:{originalTransactionId:'100',autoRenewStatus:0,autoRenewProductId:'amida_pro_monthly'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'team',status:'active',cancel_at_period_end:true,pending_plan:'pro'})
})
it.each([2,5])('removes entitlement after current Apple status confirms %s',async status=>{
 m.notification.mockResolvedValue({notificationType:'REFUND',signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status,transaction:transaction(),renewal:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'free',status:'canceled'})
})
it.each([4])('rejects grace without a verified deadline for refund status %s',async status=>{
 m.notification.mockResolvedValue({notificationType:'REFUND',signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status,transaction:transaction(),renewal:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})
it('does not remove access when current refund status is unavailable',async()=>{
 m.notification.mockResolvedValue({notificationType:'REFUND',signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockRejectedValue(new Error('Unavailable'))
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})
it('does not reconcile a refund using another account current transaction',async()=>{
 m.notification.mockResolvedValue({notificationType:'REFUND',signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),appAccountToken:'other'},renewal:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})

it.each([['amida_team_monthly','team'],['amida_pro_monthly',null]])('handles real Apple renewal preference notification for %s',async(product,pending)=>{
 m.notification.mockResolvedValue({notificationType:'DID_CHANGE_RENEWAL_PREF',signedDate:Date.now(),data:{signedTransactionInfo:'t',signedRenewalInfo:'r'}})
 m.renewal.mockResolvedValue({originalTransactionId:'100',autoRenewProductId:product})
 m.current.mockResolvedValue({status:1,transaction:transaction(),renewal:{originalTransactionId:'100',autoRenewProductId:product}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({pending_plan:pending})
})
it('does not assign a plan for an unrecognized renewal product',async()=>{
 m.notification.mockResolvedValue({notificationType:'DID_CHANGE_RENEWAL_PREF',signedDate:Date.now(),data:{signedTransactionInfo:'t',signedRenewalInfo:'r'}})
 m.renewal.mockResolvedValue({originalTransactionId:'100',autoRenewProductId:'another-app-product'})
 m.current.mockResolvedValue({status:1,transaction:transaction(),renewal:{originalTransactionId:'100',autoRenewProductId:'another-app-product'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})

it('restores a verified grace period despite an expired historical transaction',async()=>{
 const t={...transaction(),expiresDate:Date.now()-1000}
 const grace=Date.now()+100000
 m.transaction.mockResolvedValue(t)
 m.current.mockResolvedValue({status:4,transaction:t,renewal:{originalTransactionId:'100',gracePeriodExpiresDate:grace}})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'pro',status:'active',current_period_end:new Date(grace).toISOString()})
})
it('does not restore grace at or after its signed deadline',async()=>{
 m.current.mockResolvedValue({status:4,transaction:transaction(),renewal:{originalTransactionId:'100',gracePeriodExpiresDate:Date.now()-1}})
 expect((await validate(request({transactionId:'123',productId:'amida_pro_monthly'}))).status).toBe(409);expect(m.rpc).not.toHaveBeenCalled()
})

it.each(['DID_FAIL_TO_RENEW','REFUND','EXPIRED','DID_CHANGE_RENEWAL_STATUS'])('retains verified current grace even after %s notification',async type=>{
 const grace=Date.now()+100000
 m.notification.mockResolvedValue({notificationType:type,signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status:4,transaction:{...transaction(),expiresDate:1},renewal:{originalTransactionId:'100',gracePeriodExpiresDate:grace}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch).toMatchObject({plan:'pro',status:'active',current_period_end:new Date(grace).toISOString()})
})
it.each(['EXPIRED','GRACE_PERIOD_EXPIRED','DID_FAIL_TO_RENEW'])('preserves recovered current subscription after late %s',async type=>{
 m.notification.mockResolvedValue({notificationType:type,signedDate:Date.now(),data:{signedTransactionInfo:'old'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_patch.status).toBe('active')
})
it('uses the newer verified snapshot timestamp for atomic ordering',async()=>{
 const signed=Date.now()
 m.notification.mockResolvedValue({notificationType:'DID_RENEW',signedDate:signed-1000,data:{signedTransactionInfo:'old'}})
 m.current.mockResolvedValue({status:1,transaction:{...transaction(),signedDate:signed},renewal:null})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.rpc.mock.calls[0][1].p_signed_at).toBe(signed)
})

it('acknowledges a verified late event after confirmed account absence without reactivation',async()=>{
 m.account.mockResolvedValue({data:{user:null},error:{code:'user_not_found'}})
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(200)
 expect(m.current).not.toHaveBeenCalled();expect(m.rpc).not.toHaveBeenCalled()
})
it.each([{data:{user:null},error:{code:'network_error'}},{data:{user:null},error:null}])('retries uncertain account lookup instead of treating account as deleted',async result=>{
 m.account.mockResolvedValue(result)
 expect((await webhook(request({signedPayload:'outer'}))).status).toBe(500);expect(m.rpc).not.toHaveBeenCalled()
})
