// @vitest-environment node
import {beforeEach,describe,it,expect,vi} from 'vitest'
import {NextRequest} from 'next/server'
const mocks=vi.hoisted(()=>({getUser:vi.fn(),from:vi.fn()}))
vi.mock('@supabase/ssr',()=>({createServerClient:()=>({auth:{getUser:mocks.getUser},from:mocks.from})}))
import {proxy} from '../../proxy'
describe('authentication routes with an existing session',()=>{
 beforeEach(()=>{vi.clearAllMocks();mocks.getUser.mockResolvedValue({data:{user:{id:'test-user'}}});mocks.from.mockImplementation(()=>{throw Error('Authentication flow must not query onboarding')})})
 it.each(['/login?error=auth','/forgot-password','/reset-password','/auth/confirm?token_hash=expired&type=recovery','/auth/callback?code=example'])('preserves %s and its error or recovery UI',async path=>{
  const response=await proxy(new NextRequest('http://localhost:3102'+path))
  expect(response.headers.get('location')).toBeNull()
  expect(mocks.from).not.toHaveBeenCalled()
 })
 it.each(['/terms', '/privacy'])('allows %s before and after signing in', async path => {
  for (const user of [null, {id:'test-user'}]) {
   mocks.getUser.mockResolvedValue({data:{user}})
   const response = await proxy(new NextRequest('http://localhost:3102'+path))
   expect(response.headers.get('location')).toBeNull()
   expect(mocks.from).not.toHaveBeenCalled()
  }
 })
 it.each(['/login','/signup'])('still redirects an authenticated user from %s',async path=>{
  const response=await proxy(new NextRequest('http://localhost:3102'+path))
  expect(response.headers.get('location')).toBe('http://localhost:3102/dashboard')
 })
 it('still protects private pages when signed out',async()=>{
  mocks.getUser.mockResolvedValue({data:{user:null}})
  const response=await proxy(new NextRequest('http://localhost:3102/settings'))
  expect(response.headers.get('location')).toBe('http://localhost:3102/login?redirect=%2Fsettings')
 })
})
