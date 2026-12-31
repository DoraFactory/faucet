import { defineConfig } from '@playwright/test'

const port = 3487
const baseURL = 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
    viewport: { width: 1440, height: 940 }
  },
  webServer: {
    command: 'node scripts/start.mjs',
    env: {
      PORT: String(port),
      FAUCET_HOST: '127.0.0.1',
      FAUCET_MODE: 'mock',
      FAUCET_USE_EXAMPLES: 'true',
      FAUCET_PAUSED: 'false'
    },
    url: baseURL + '/api/health',
    reuseExistingServer: false,
    timeout: 60_000
  }
})
