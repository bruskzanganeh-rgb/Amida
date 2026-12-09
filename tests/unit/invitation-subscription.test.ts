import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ from: vi.fn(), getUser: vi.fn(), adminFrom: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: m.getUser }, from: m.from }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ success: true }), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: m.adminFrom }) }))
vi.mock('resend', () => ({ Resend: class { emails = { send: m.send } } }))
import { POST } from '@/app/api/invitations/create/route'
import { NextRequest } from 'next/server'
beforeEach(() => { vi.clearAllMocks(); m.getUser.mockResolvedValue({ data: { user: { id: 'owner' } } }) })
it.each([
  { data: { plan: 'free', status: 'active' }, error: null, status: 403 },
  { data: { plan: 'team', status: 'canceled' }, error: null, status: 403 },
  { data: null, error: { message: 'unavailable' }, status: 500 },
])('uses the owner subscription and stops before creating invitations ($status)', async ({data,error,status}) => {
  const membership = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({data:{company_id:'company',role:'owner'},error:null}) }
  const subscription = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({data,error}) }
  m.from.mockReturnValueOnce(membership).mockReturnValueOnce(subscription)
  const response = await POST(new NextRequest('http://localhost/api/invitations/create',{method:'POST',body:'{}'}))
  expect(response.status).toBe(status)
  expect(subscription.eq).toHaveBeenCalledWith('user_id','owner')
  expect(subscription.eq).toHaveBeenCalledWith('company_id','company')
  expect(m.from).toHaveBeenCalledTimes(2)
})

function query(data: unknown, error: unknown = null) {
  const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({data,error}), single: vi.fn().mockResolvedValue({data,error}), in: vi.fn().mockResolvedValue({data,error}) }
  return q
}
it.each([
  [{data:{id:'email'},error:null},true],
  [{data:null,error:{message:'rejected'}},false],
  [{data:null,error:null},false],
])('reports only confirmed email delivery acceptance',async(result,expected)=>{
 m.from.mockImplementation(table=> table==='company_members'?query({company_id:'company',role:'owner'}):table==='subscriptions'?query({plan:'team',status:'active'}):table==='companies'?query({company_name:'Test'}):query({id:'invite',token:'test-token',expires_at:null}))
 m.adminFrom.mockImplementation(table=>table==='company_invitations'?query({token:'test-token'}):query([{key:'resend_api_key',value:'test-key'}]))
 m.send.mockResolvedValue(result)
 const response=await POST(new NextRequest('http://localhost/api/invitations/create',{method:'POST',headers:{origin:'http://localhost'},body:JSON.stringify({email:'test@example.invalid'})}))
 expect(response.status).toBe(200)
 const data=await response.json();expect(data.emailSent).toBe(expected);expect(data.url).toContain('/signup?invite=')
})
it('does not claim an invitation was created without a confirmed row',async()=>{
 m.from.mockReturnValueOnce(query({company_id:'company',role:'owner'})).mockReturnValueOnce(query({plan:'team',status:'active'})).mockReturnValueOnce(query(null))
 const response=await POST(new NextRequest('http://localhost/api/invitations/create',{method:'POST',body:'{}'}))
 expect(response.status).toBe(500);expect(m.send).not.toHaveBeenCalled()
})

it('uses the configured app URL and treats the company name as plain text in email',async()=>{
 vi.stubEnv('NEXT_PUBLIC_APP_URL','https://app.amida.example')
 m.from.mockImplementation(table=>table==='company_members'?query({company_id:'company',role:'owner'}):table==='subscriptions'?query({plan:'team',status:'active'}):table==='companies'?query({company_name:'Band <img src=x onerror=alert(1)> & Co'}):query({id:'invite',expires_at:null}))
 m.adminFrom.mockImplementation(table=>table==='company_invitations'?query({token:'test-token'}):query([{key:'resend_api_key',value:'test-key'}]))
 m.send.mockResolvedValue({data:{id:'email'},error:null})
 try {
  const response=await POST(new NextRequest('https://internal.example/api/invitations/create',{method:'POST',headers:{origin:'https://evil.example'},body:JSON.stringify({email:'test@example.invalid'})}))
  const data=await response.json();expect(data.url).toBe('https://app.amida.example/signup?invite=test-token')
  const message=m.send.mock.calls[0][0]
  expect(message.html).not.toContain('<img')
  expect(message.html).toContain('Band &lt;img src=x onerror=alert(1)&gt; &amp; Co')
  expect(message.html).not.toContain('evil.example')
 } finally {vi.unstubAllEnvs()}
})
it.each([{email:['one@example.invalid']},{email:'not-an-email'},null])('rejects invalid recipient bodies before writing',async body=>{
 m.from.mockReturnValueOnce(query({company_id:'company',role:'owner'})).mockReturnValueOnce(query({plan:'team',status:'active'}))
 const response=await POST(new NextRequest('https://app.amida.example/api/invitations/create',{method:'POST',body:JSON.stringify(body)}))
 expect(response.status).toBe(400);expect(m.from).toHaveBeenCalledTimes(2);expect(m.send).not.toHaveBeenCalled()
})
