'use client'
import {useTranslations} from 'next-intl'
import {Button} from '@/components/ui/button'
export function MailReviewNotice({requestId}:{requestId:string}){
 const t=useTranslations('invoice')
 return <section role="alert" className="space-y-3 rounded-lg border p-4 text-sm">
  <h3 className="font-semibold">{t('mailReviewTitle')}</h3>
  <p className="text-muted-foreground">{t('mailReviewDescription')}</p>
  <div><p className="text-xs text-muted-foreground">{t('mailReviewReference')}</p><code className="block break-all select-all text-xs">{requestId}</code></div>
  <Button asChild variant="outline" className="h-11 md:h-9"><a href={`mailto:support@babalisk.com?subject=${encodeURIComponent('Amida email review '+requestId)}`}>{t('mailReviewContact')}</a></Button>
 </section>
}
