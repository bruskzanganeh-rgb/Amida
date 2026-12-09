/** The composer accepts plain text, never executable email HTML. */
export function invoiceMessageHtml(message: string | undefined): string | undefined {
  if (!message) return undefined
  const escaped = message.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
  return `<p>${escaped.replace(/\r\n|\r|\n/g, '<br>')}</p>`
}
