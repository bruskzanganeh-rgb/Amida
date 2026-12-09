import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from '@/lib/stripe'
import { ownerRestartCheckout } from '@/lib/business-owner-restart'

async function review(request: Request, open: boolean) {
  const {data:{user}}=await (await createClient()).auth.getUser()
  if (!user) return NextResponse.json({error:'Sign in required'},{status:401})
  const offer=new URL(request.url).searchParams.get('offer')
  if (!offer) return NextResponse.json({error:'Missing offer'},{status:400})
  try {
    const result=await ownerRestartCheckout(getStripe(),createAdminClient(),user.id,offer,open)
    return NextResponse.json(result,{status:!result && open ? 409 : 200,headers:{'Cache-Control':'no-store'}})
  } catch { return NextResponse.json({error:'Could not verify restart terms. Please retry.'},{status:503}) }
}
export const GET=(request:Request)=>review(request,false)
export const POST=(request:Request)=>review(request,true)
