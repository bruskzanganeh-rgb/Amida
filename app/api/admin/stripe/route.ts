import { adminSubscriptionReport } from '@/lib/admin-subscription-report'
import { NextResponse } from 'next/server'
import { verifyAdmin } from '@/lib/admin'

export async function GET() {
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const { supabase } = auth

  let report
  try {
    report = await adminSubscriptionReport(supabase)
  } catch {
    return NextResponse.json({ error: 'Subscription report unavailable' }, {status: 503})
  }

  // 2. Recent webhook events from audit_logs (exclude E2E test company)
  const TEST_COMPANY_ID = '11111111-1111-1111-1111-111111111111'
  const { data: events } = await supabase
    .from('audit_logs')
    .select('*')
    .eq('table_name', 'subscriptions')
    .not('new_data->>company_id', 'eq', TEST_COMPANY_ID)
    .order('created_at', { ascending: false })
    .limit(20)

  // 3. Webhook config
  const webhookUrl = `${process.env.NEXT_PUBLIC_APP_URL || ''}/api/stripe/webhook`
  const webhookConfigured = !!process.env.STRIPE_WEBHOOK_SECRET

  return NextResponse.json({
    metrics: {
      mrr: report.mrr,
      arr: report.arr,
      monthlyCount: report.monthlySubscribers,
      yearlyCount: report.yearlySubscribers,
      adminSetCount: report.adminSetPro,
      activePro: report.proUsers,
      cancelingCount: report.cancelingCount,
      pastDueCount: report.pastDueCount,
    },
    events: events || [],
    webhookUrl,
    webhookConfigured,
  })
}
