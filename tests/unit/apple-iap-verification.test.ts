import { afterEach, expect, it, vi } from 'vitest'
import { rootCertificates } from 'node:tls'
import { generateKeyPairSync, X509Certificate } from 'node:crypto'
import { assertApplePurchaseConfigured, appleVerifier, verifiedAppleTransaction } from '@/lib/apple-iap-verification'
afterEach(() => vi.unstubAllEnvs())
it.each(['development', 'production', 'test'])('never bypasses missing verification in %s', async mode => {
  vi.stubEnv('NODE_ENV', mode)
  vi.stubEnv('APPLE_IAP_ENVIRONMENT', '')
  expect(() => appleVerifier()).toThrow('environment missing')
  await expect(verifiedAppleTransaction('123')).rejects.toThrow('environment missing')
})
it('rejects missing trust roots even with a configured bundle', () => {
  vi.stubEnv('APPLE_IAP_ENVIRONMENT', 'Sandbox')
  vi.stubEnv('APPLE_IAP_BUNDLE_ID', 'com.babalisk.amida')
  vi.stubEnv('APPLE_IAP_ROOT_CERTIFICATES_BASE64', '')
  expect(() => appleVerifier()).toThrow('configuration missing')
})
it('rejects an arbitrary untrusted certificate instead of decoding a payload', () => {
  vi.stubEnv('APPLE_IAP_ENVIRONMENT', 'Sandbox')
  vi.stubEnv('APPLE_IAP_BUNDLE_ID', 'com.babalisk.amida')
  vi.stubEnv('APPLE_IAP_ROOT_CERTIFICATES_BASE64', Buffer.from('not a certificate').toString('base64'))
  expect(() => appleVerifier()).toThrow()
})
it('requires the app identity for production verification', () => {
  vi.stubEnv('APPLE_IAP_ENVIRONMENT', 'Production')
  vi.stubEnv('APPLE_IAP_BUNDLE_ID', 'com.babalisk.amida')
  vi.stubEnv('APPLE_IAP_ROOT_CERTIFICATES_BASE64', 'YQ==')
  vi.stubEnv('APPLE_IAP_APP_ID', '')
  expect(() => appleVerifier()).toThrow('configuration missing')
})

it('requires a readable signing key before purchase and accepts a local ES256 test configuration', () => {
  vi.stubEnv('APPLE_IAP_ENVIRONMENT', 'Sandbox')
  vi.stubEnv('APPLE_IAP_BUNDLE_ID', 'com.babalisk.amida')
  vi.stubEnv('APPLE_IAP_ROOT_CERTIFICATES_BASE64', new X509Certificate(rootCertificates[0]).raw.toString('base64'))
  vi.stubEnv('APPLE_IAP_KEY_ID', 'test-key')
  vi.stubEnv('APPLE_IAP_ISSUER_ID', 'test-issuer')
  vi.stubEnv('APPLE_IAP_PRIVATE_KEY', '')
  expect(assertApplePurchaseConfigured).toThrow('credentials missing')
  vi.stubEnv('APPLE_IAP_PRIVATE_KEY', 'unreadable')
  expect(assertApplePurchaseConfigured).toThrow()
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  vi.stubEnv('APPLE_IAP_PRIVATE_KEY', privateKey.export({format:'pem',type:'pkcs8'}).toString())
  expect(assertApplePurchaseConfigured).not.toThrow()
})
