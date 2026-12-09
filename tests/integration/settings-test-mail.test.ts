// @vitest-environment node
import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { authFetch } from './helpers'

it('reports test mail acceptance only when the local provider confirms it', async () => {
  const recipient = 'sender-check@amida.example'
  const messages: Array<{to: string[]; from: string}> = []
  const capture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    messages.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.setHeader('content-type', 'application/json')
    if (messages.length === 1) {
      res.writeHead(422)
      res.end(JSON.stringify({name:'validation_error', message:'Unverified test sender'}))
    } else res.end(JSON.stringify({id:'20261205-0000-4000-8000-000000000001'}))
  })
  capture.listen(58400, '127.0.0.1')
  await once(capture, 'listening')
  try {
    const send = () => authFetch('/api/settings/test-email', {method:'POST', body:JSON.stringify({to_email:recipient})})
    expect((await send()).status).toBe(502)
    const accepted = await send()
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({success:true})
    expect(messages).toHaveLength(2)
    for (const message of messages) {
      expect(message.to).toEqual([recipient])
      expect(message.from).toMatch(/^Amida <[^>]+>$/)
    }
  } finally {
    capture.closeAllConnections()
    await new Promise<void>(resolve => capture.close(() => resolve()))
  }
})
