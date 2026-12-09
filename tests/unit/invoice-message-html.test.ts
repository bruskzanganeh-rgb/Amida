import {expect,it} from 'vitest'
import {invoiceMessageHtml} from '@/lib/invoices/email-message'
it('renders markup-looking input as literal text without active elements',()=>{
 const message='<img src="https://tracker.invalid" onerror="alert(1)"><a href="https://fake.invalid">Pay here</a><script>alert(1)</script>'
 const element=document.createElement('div');element.innerHTML=invoiceMessageHtml(message)!
 expect(element.querySelectorAll('img,a,script')).toHaveLength(0)
 expect(element.textContent).toBe(message)
})
it('preserves musician names, amounts, quotes and ampersands without entity interpretation',()=>{
 const message='Björk & Co <ensemble> — €250, "thanks" &lt;literal&gt;'
 const element=document.createElement('div');element.innerHTML=invoiceMessageHtml(message)!
 expect(element.textContent).toBe(message)
})
it('preserves paragraph spacing across platform line endings',()=>{
 expect(invoiceMessageHtml('One\r\n\r\nTwo\rThree\nFour')).toBe('<p>One<br><br>Two<br>Three<br>Four</p>')
})
it('omits empty HTML without manufacturing a blank message',()=>{
 expect(invoiceMessageHtml('')).toBeUndefined();expect(invoiceMessageHtml(undefined)).toBeUndefined()
})
