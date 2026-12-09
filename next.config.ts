import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

// Only the isolated development launcher enables local Supabase access.
const localTestSource = process.env.NODE_ENV === 'development' &&
  process.env.AMIDA_LOCAL_RELEASE_TEST === '1' &&
  process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:58321'
  ? ' http://127.0.0.1:58321 ws://127.0.0.1:58321' : ''

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co" + localTestSource,
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.stripe.com https://api.anthropic.com https://api.frankfurter.dev" + localTestSource,
  "frame-src 'self' blob: https://js.stripe.com https://*.supabase.co" + localTestSource,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

const nextConfig: NextConfig = {
  ...(localTestSource && process.env.AMIDA_ISOLATED_DEV === '1' ? {distDir:'.release-test/next-isolated'} : {}),
  // Keep repository instructions maintained by the project, not generated at startup.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The expense exporter reads these server-side; include them in deployed functions.
  outputFileTracingIncludes: {
    '/api/expenses/export': [
      './public/fonts/Inter-Regular.ttf',
      './public/fonts/Inter-Bold.ttf',
      './resources/fonts/*.ttf',
      './resources/fonts/OFL-*.txt',
    ],
  },
  serverExternalPackages: ['@napi-rs/canvas'],
  webpack: localTestSource ? (config) => {
    // PDF.js' unminified bundle declares webpack runtime names that collide
    // with the development wrapper. Its shipped minified ESM has the same API.
    config.resolve.alias['pdfjs-dist$'] = 'pdfjs-dist/build/pdf.min.mjs'
    return config
  } : undefined,
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        { key: 'Content-Security-Policy', value: cspDirectives },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-DNS-Prefetch-Control', value: 'on' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
      ],
    },
  ],
}

export default withNextIntl(nextConfig)
