import { createPrivateKey } from 'node:crypto'
import { AppStoreServerAPIClient, Environment, SignedDataVerifier } from '@apple/app-store-server-library'

// Trust roots must be DER certificates from Apple PKI, provisioned by the operator.
// Never accept a trust root, environment or bundle ID from the purchase request.
function configuration() {
  const name = process.env.APPLE_IAP_ENVIRONMENT
  if (name !== 'Sandbox' && name !== 'Production') throw new Error('Apple verification environment missing')
  const roots = process.env.APPLE_IAP_ROOT_CERTIFICATES_BASE64?.split(',').filter(Boolean)
  const bundle = process.env.APPLE_IAP_BUNDLE_ID
  const appId = Number(process.env.APPLE_IAP_APP_ID)
  if (!roots?.length || !bundle || (name === 'Production' && (!Number.isSafeInteger(appId) || appId <= 0))) {
    throw new Error('Apple verification configuration missing')
  }
  return { environment: name === 'Production' ? Environment.PRODUCTION : Environment.SANDBOX,
    bundle, appId: name === 'Production' ? appId : undefined, roots: roots.map(root => Buffer.from(root, 'base64')) }
}

export function appleVerifier() {
  const c = configuration()
  return new SignedDataVerifier(c.roots, true, c.environment, c.bundle, c.appId)
}

function appleClient() {
  const c = configuration()
  const key = process.env.APPLE_IAP_PRIVATE_KEY
  const keyId = process.env.APPLE_IAP_KEY_ID
  const issuer = process.env.APPLE_IAP_ISSUER_ID
  if (!key || !keyId || !issuer) throw new Error('Apple API credentials missing')
  return new AppStoreServerAPIClient(key, keyId, issuer, c.bundle, c.environment)
}

/** Check locally provisioned verification material before StoreKit can accept payment. */
export function assertApplePurchaseConfigured() {
  appleVerifier()
  appleClient()
  const key = createPrivateKey(process.env.APPLE_IAP_PRIVATE_KEY!)
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Apple signing key must support ES256')
  }
}

export async function verifiedAppleTransaction(transactionId: string) {
  const client = appleClient()
  const result = await client.getTransactionInfo(transactionId)
  if (!result.signedTransactionInfo) throw new Error('Apple transaction missing')
  return appleVerifier().verifyAndDecodeTransaction(result.signedTransactionInfo)
}

/** Fetch current state, not just a valid signature on a historical transaction. */
export async function verifiedAppleSubscription(originalId: string) {
  const c = configuration()
  const response = await appleClient().getAllSubscriptionStatuses(originalId)
  if (response.bundleId !== c.bundle || response.environment !== c.environment ||
    (c.appId !== undefined && response.appAppleId !== c.appId)) throw new Error('Apple status identity mismatch')
  const matches = response.data?.flatMap(group => group.lastTransactions || []).filter(item => item.originalTransactionId === originalId) || []
  if (matches.length !== 1 || !matches[0].signedTransactionInfo || ![1, 2, 3, 4, 5].includes(matches[0].status!)) {
    throw new Error('Unambiguous Apple subscription status missing')
  }
  const item = matches[0]
  const verifier = appleVerifier()
  const transaction = await verifier.verifyAndDecodeTransaction(item.signedTransactionInfo!)
  if (transaction.originalTransactionId !== originalId || !transaction.signedDate) throw new Error('Apple status transaction mismatch')
  const renewal = item.signedRenewalInfo ? await verifier.verifyAndDecodeRenewalInfo(item.signedRenewalInfo) : null
  if (renewal && renewal.originalTransactionId !== originalId) throw new Error('Apple status renewal mismatch')
  return { status: item.status!, transaction, renewal }
}
