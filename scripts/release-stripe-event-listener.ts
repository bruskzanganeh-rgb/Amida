import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

/** Relays only this synthetic checkout. The original signed body reaches the built app. */
export async function startCheckoutListener(
  sessionId: string,
  config: Record<string, string>,
  local: Record<string, string>,
) {
  assert(sessionId.startsWith('cs_test_') && config.STRIPE_SECRET_KEY.startsWith('sk_test_'))
  assert.equal(local.API_URL, 'http://127.0.0.1:58321')
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) assert(!existsSync(file))
  const cli = '.release-test/stripe-cli'
  const cliEnv: NodeJS.ProcessEnv = { NODE_ENV:'test', PATH: process.env.PATH, HOME: process.env.HOME, STRIPE_API_KEY: config.STRIPE_SECRET_KEY,
    STRIPE_NO_AUTO_UPDATE: '1', STRIPE_CLI_TELEMETRY_OPTOUT: '1' }
  const signingKey = execFileSync(cli, ['listen', '--print-secret'], {
    env: cliEnv, timeout: 20000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
  assert(/^whsec_\w+$/.test(signingKey), 'Expected a test listener signing secret')
  let delivered = false
  let listener: ChildProcess | undefined
  let app: ChildProcess | undefined
  let appPort = 0
  const filter = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks).toString('utf8')
      const event = JSON.parse(body)
      const signature = req.headers['stripe-signature']
      if (event.livemode === false && event.type === 'checkout.session.completed' &&
          event.data?.object?.id === sessionId && typeof signature === 'string') {
        const response = await fetch(`http://127.0.0.1:${appPort}/api/stripe/webhook`, {
          method: 'POST', headers: { 'stripe-signature': signature, 'content-type': 'application/json' }, body,
        })
        delivered = response.ok && (await response.json()).received === true
        res.statusCode = delivered ? 200 : 502
      }
    } catch { res.statusCode = 500 }
    res.end()
  })
  const close = () => { listener?.kill(); filter.close(); app?.kill() }
  try {
    await new Promise<void>((resolve, reject) => filter.once('error', reject).listen(0, '127.0.0.1', resolve))
    const port = (filter.address() as AddressInfo).port
    app = spawn('node_modules/.bin/next', ['start','--hostname','127.0.0.1','--port','0'], {
      env: { NODE_ENV:'production', PATH: process.env.PATH, HOME: process.env.HOME, ...config, STRIPE_WEBHOOK_SECRET: signingKey,
        NEXT_TELEMETRY_DISABLED:'1', NEXT_PUBLIC_SUPABASE_URL:local.API_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY:local.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY:local.SERVICE_ROLE_KEY },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    app.stdout?.on('data', chunk => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:(\d+)/)
      if (match) appPort = Number(match[1])
    })
    for (let i=0; i<100 && !appPort && app.exitCode===null; i++) await delay(100)
    assert(appPort && app.exitCode===null, 'Isolated webhook receiver must start')
    listener = spawn(cli,['listen','--events','checkout.session.completed','--forward-to',`http://127.0.0.1:${port}/`], {
      env:cliEnv, stdio:['ignore','pipe','pipe'],
    })
    let ready=false
    const checkReady = (chunk: Buffer) => { if (chunk.toString().includes('Ready!')) ready=true }
    listener.stdout?.on('data',checkReady)
    listener.stderr?.on('data',checkReady)
    for (let i=0; i<200 && !ready && listener.exitCode===null; i++) await delay(100)
    assert(ready && listener.exitCode===null,'Stripe test event listener must be ready')
    return { close, delivered:()=>delivered }
  } catch (error) { close(); throw error }
}
