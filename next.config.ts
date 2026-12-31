import type { NextConfig } from 'next'
const config: NextConfig = {
  output: 'standalone',
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: [
    '@cosmjs/stargate',
    '@cosmjs/proto-signing',
    '@cosmjs/crypto',
    '@cosmjs/encoding',
    'cosmjs-types',
    'viem'
  ],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Content-Security-Policy',
            value:
              "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; frame-src https://challenges.cloudflare.com; font-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com" +
              (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '')
          }
        ]
      }
    ]
  }
}
export default config
