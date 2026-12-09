import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({get:vi.fn(),statuses:vi.fn(),verify:vi.fn(),renewal:vi.fn()}))
vi.mock('@apple/app-store-server-library',()=>({
 Environment:{SANDBOX:'Sandbox',PRODUCTION:'Production'},
 AppStoreServerAPIClient:class {getTransactionInfo=m.get;getAllSubscriptionStatuses=m.statuses},
 SignedDataVerifier:class {verifyAndDecodeTransaction=m.verify;verifyAndDecodeRenewalInfo=m.renewal},
}))
import {verifiedAppleTransaction,verifiedAppleSubscription} from '@/lib/apple-iap-verification'
beforeEach(()=>{
 vi.clearAllMocks()
 for(const [key,value] of Object.entries({APPLE_IAP_ENVIRONMENT:'Sandbox',APPLE_IAP_BUNDLE_ID:'com.babalisk.amida',APPLE_IAP_ROOT_CERTIFICATES_BASE64:'YQ==',APPLE_IAP_PRIVATE_KEY:'test',APPLE_IAP_KEY_ID:'test',APPLE_IAP_ISSUER_ID:'test'}))vi.stubEnv(key,value)
})
afterEach(()=>vi.unstubAllEnvs())
it('passes only the API-returned signed transaction to the verifier',async()=>{
 m.get.mockResolvedValue({signedTransactionInfo:'signed'});m.verify.mockResolvedValue({transactionId:'123'})
 expect(await verifiedAppleTransaction('123')).toEqual({transactionId:'123'})
 expect(m.get).toHaveBeenCalledWith('123');expect(m.verify).toHaveBeenCalledWith('signed')
})
it('rejects API failure before decoding',async()=>{
 m.get.mockRejectedValue(new Error('Apple API unavailable'))
 await expect(verifiedAppleTransaction('123')).rejects.toThrow();expect(m.verify).not.toHaveBeenCalled()
})
it('rejects a response with no signed transaction',async()=>{
 m.get.mockResolvedValue({})
 await expect(verifiedAppleTransaction('123')).rejects.toThrow('transaction missing');expect(m.verify).not.toHaveBeenCalled()
})
it('propagates signature failure instead of returning decoded data',async()=>{
 m.get.mockResolvedValue({signedTransactionInfo:'forged'});m.verify.mockRejectedValue(new Error('Invalid signature'))
 await expect(verifiedAppleTransaction('123')).rejects.toThrow('Invalid signature')
})

const statusResponse=()=>({bundleId:'com.babalisk.amida',environment:'Sandbox',data:[{lastTransactions:[{originalTransactionId:'100',status:1,signedTransactionInfo:'current',signedRenewalInfo:'renewal'}]}]})
it('verifies the matching current transaction and renewal from Apple',async()=>{
 m.statuses.mockResolvedValue(statusResponse());m.verify.mockResolvedValue({originalTransactionId:'100',signedDate:123});m.renewal.mockResolvedValue({originalTransactionId:'100'})
 expect((await verifiedAppleSubscription('100')).status).toBe(1)
 expect(m.statuses).toHaveBeenCalledWith('100');expect(m.verify).toHaveBeenCalledWith('current');expect(m.renewal).toHaveBeenCalledWith('renewal')
})
it.each([{bundleId:'other'},{environment:'Production'},{data:[]},{data:[{lastTransactions:[{originalTransactionId:'200',status:1,signedTransactionInfo:'other'}]}]}])('rejects mismatched or missing status: %j',async patch=>{
 m.statuses.mockResolvedValue({...statusResponse(),...patch})
 await expect(verifiedAppleSubscription('100')).rejects.toThrow();expect(m.verify).not.toHaveBeenCalled()
})
it('rejects duplicate status identities',async()=>{
 const r=statusResponse();r.data.push(r.data[0]);m.statuses.mockResolvedValue(r)
 await expect(verifiedAppleSubscription('100')).rejects.toThrow('Unambiguous');expect(m.verify).not.toHaveBeenCalled()
})
it('rejects signed transaction identity mismatch',async()=>{
 m.statuses.mockResolvedValue(statusResponse());m.verify.mockResolvedValue({originalTransactionId:'200',signedDate:123})
 await expect(verifiedAppleSubscription('100')).rejects.toThrow('transaction mismatch')
})
it('rejects signed renewal identity mismatch',async()=>{
 m.statuses.mockResolvedValue(statusResponse());m.verify.mockResolvedValue({originalTransactionId:'100',signedDate:123});m.renewal.mockResolvedValue({originalTransactionId:'200'})
 await expect(verifiedAppleSubscription('100')).rejects.toThrow('renewal mismatch')
})
it('does not use historical data after current-status API failure',async()=>{
 m.statuses.mockRejectedValue(new Error('Unavailable'))
 await expect(verifiedAppleSubscription('100')).rejects.toThrow('Unavailable');expect(m.verify).not.toHaveBeenCalled()
})

it('rejects a production status response for another app ID',async()=>{
 vi.stubEnv('APPLE_IAP_ENVIRONMENT','Production');vi.stubEnv('APPLE_IAP_APP_ID','123')
 m.statuses.mockResolvedValue({...statusResponse(),environment:'Production',appAppleId:456})
 await expect(verifiedAppleSubscription('100')).rejects.toThrow('identity mismatch');expect(m.verify).not.toHaveBeenCalled()
})
it('accepts the configured production app identity',async()=>{
 vi.stubEnv('APPLE_IAP_ENVIRONMENT','Production');vi.stubEnv('APPLE_IAP_APP_ID','123')
 m.statuses.mockResolvedValue({...statusResponse(),environment:'Production',appAppleId:123})
 m.verify.mockResolvedValue({originalTransactionId:'100',signedDate:123});m.renewal.mockResolvedValue({originalTransactionId:'100'})
 expect((await verifiedAppleSubscription('100')).status).toBe(1)
})
