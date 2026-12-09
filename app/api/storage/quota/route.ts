import { retryAbandonedDocumentCleanup } from '@/lib/documents/cleanup-abandoned-document'
import { retryAbandonedReceiptCleanup } from '@/lib/expenses/cleanup-abandoned-receipt'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkStorageQuota } from '@/lib/usage'

export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rawSize = new URL(request.url).searchParams.get('incomingBytes')
    const incomingBytes = rawSize === null ? 0 : Number(rawSize)
    if ((rawSize !== null && !/^\d+$/.test(rawSize)) || !Number.isSafeInteger(incomingBytes) || incomingBytes < 0) {
      return NextResponse.json({error: 'Invalid file size'}, {status: 400})
    }
    const quota = await checkStorageQuota(user.id, incomingBytes)
    await retryAbandonedReceiptCleanup(createAdminClient(),user.id)
    await retryAbandonedDocumentCleanup(createAdminClient(),user.id)

    return NextResponse.json({
      allowed: quota.allowed,
      unlimited: quota.limitBytes === Infinity,
      usedBytes: quota.usedBytes,
      limitBytes: quota.limitBytes,
      plan: quota.plan,
    })
  } catch (error) {
    console.error('Storage quota error:', error)
    return NextResponse.json(
      { error: 'Could not fetch storage quota' },
      { status: 500 }
    )
  }
}
