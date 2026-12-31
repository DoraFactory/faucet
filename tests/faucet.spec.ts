import { once } from 'node:events'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import networks from '../config/chains.example.json' with { type: 'json' }
import { networksSchema } from '../src/config/schema'
import { randomRecipient } from './recipient'

const [atlas, orbit, prism] = networksSchema.parse(networks).chains

async function expectDescription(page: Page, chain: typeof atlas) {
  const description = `Get ${chain.token.symbol} tokens for transactions on ${chain.name}.`
  await expect(page.locator('main h1 + p')).toHaveText(description)
  await expect(page.locator('head meta[name="description"]')).toHaveAttribute('content', description)
}

test('claim, validation, keyboard navigation and duplicate prevention', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByText('12,840 TEST')).toBeVisible()
  await expectDescription(page, atlas)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath('desktop.png'), fullPage: true })
  const field = page.getByLabel('Wallet address')
  await expect(field).toHaveValue('')
  await expect(page.getByRole('button', { name: /use example/i })).toHaveCount(0)
  await page.getByRole('button', { name: 'How it works' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog')).not.toContainText(/use example/i)
  await page.keyboard.press('Escape')
  const submit = page.getByRole('button', { name: 'Request tokens' })
  await submit.click()
  await expect(page.locator('form').getByRole('alert')).toContainText('Enter your wallet')
  await field.fill('demo '.repeat(12))
  await expect(field).toHaveValue('')
  await expect(page.locator('form').getByRole('alert')).toContainText('Only enter a public address')
  await field.fill('0x' + 'ab'.repeat(32))
  await expect(field).toHaveValue('')
  await field.fill('atlas1invalid')
  await submit.click()
  await expect(page.locator('form').getByRole('alert')).toContainText('valid address')
  const address = randomRecipient(atlas)
  await field.fill(address)
  await submit.click()
  await expect(page.getByRole('heading', { name: 'Demo claim successful' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to faucet' }).click()
  await expect(field).toHaveValue('')
  await field.fill(address)
  await submit.click()
  await expect(page.locator('form').getByRole('alert')).toContainText('claim limit')
  await page.locator('#network').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByText('0.1 ORB', { exact: true })).toBeVisible()
  await expectDescription(page, orbit)
  await expect(field).toHaveValue('')
  await field.fill(randomRecipient(orbit))
  await submit.click()
  await expect(page.getByRole('heading', { name: 'Demo claim successful' })).toBeVisible()
  expect(errors).toEqual([])
})

test('mobile network switch and copy controls', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByText('12,840 TEST')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath('mobile.png'), fullPage: true })
  await page.locator('#network').click()
  await page.getByRole('option', { name: 'Prism Testnet' }).click()
  await expect(page.getByText('5 PRM', { exact: true })).toBeVisible()
  await expectDescription(page, prism)
  const field = page.getByLabel('Wallet address')
  await expect(field).toHaveValue('')
  await expect(page.getByRole('button', { name: /use example/i })).toHaveCount(0)
  await field.fill(randomRecipient(prism))
  await page.getByRole('button', { name: 'Request tokens' }).click()
  await expect(page.getByRole('button', { name: 'Copy transaction hash' })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 650 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

async function withCustomFaucet(
  info: TestInfo,
  chains: (typeof atlas)[],
  site: Record<string, unknown>,
  check: (url: string) => Promise<void>
) {
  const { spawn } = await import('node:child_process')
  const fs = await import('node:fs')
  const root = info.outputPath('custom')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(root + '/chains.json', JSON.stringify({ chains }))
  fs.writeFileSync(root + '/site.json', JSON.stringify(site))
  const url = 'http://127.0.0.1:3489'
  const server = spawn(process.execPath, ['.next/standalone/server.js'], {
    env: {
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      PORT: '3489',
      HOSTNAME: '127.0.0.1',
      FAUCET_MODE: 'mock',
      FAUCET_PAUSED: 'true',
      FAUCET_CONFIG_DIR: root,
      FAUCET_USE_EXAMPLES: 'false'
    }
  })
  try {
    await expect
      .poll(
        () =>
          fetch(url + '/api/health')
            .then((r) => r.ok)
            .catch(() => false),
        { timeout: 15000 }
      )
      .toBe(true)
    await check(url)
  } finally {
    if (server.exitCode === null) {
      const closed = once(server, 'exit')
      server.kill()
      await closed
    }
  }
}

test('a single branded network hides the picker and respects paused mode', async ({ page }, info) => {
  await withCustomFaucet(
    info,
    [orbit],
    {
      name: 'Demo network',
      title: 'Get test tokens',
      theme: { primary: '#6348D8' },
      features: { showBalance: false, showFaucetAddress: false, showFooter: false }
    },
    async (url) => {
      await page.goto(url)
      await expect(page.getByText('Get test tokens', { exact: true })).toBeVisible()
      await expect(page.getByText('Orbit Testnet', { exact: true })).toBeVisible()
      await expectDescription(page, orbit)
      await expect(page.locator('#network')).toHaveCount(0)
      await expect(page.locator('footer')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
      await expect(page.getByText('Faucet balance')).toHaveCount(0)
      const button = page.getByRole('button', { name: 'Request tokens' })
      await expect(button).toBeDisabled()
      await expect(button).toHaveCSS('background-color', 'rgb(99, 72, 216)')
      await page.screenshot({ path: info.outputPath('branded.png') })
    }
  )
})

test('localized UI follows the color scheme and respects opt-out of network memory', async ({
  page
}, info) => {
  await withCustomFaucet(
    info,
    [atlas, orbit],
    {
      language: 'zh-CN',
      colorMode: 'system',
      announcement: '测试网正在维护。',
      features: { rememberNetwork: false }
    },
    async (url) => {
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(url)
      await expect(page.getByRole('heading', { name: '测试网水龙头' })).toBeVisible()
      await expect(page.getByText('测试网正在维护。')).toBeVisible()
      const card = page.getByRole('region', { name: '测试币水龙头' })
      await expect(card).toHaveCSS('background-color', 'rgb(32, 33, 42)')
      await expect(page.getByRole('button', { name: '领取测试币' })).toBeDisabled()
      await page.locator('#network').click()
      await page.getByRole('option', { name: orbit.name }).click()
      await expect(page.locator('main h1 + p')).toContainText('领取 ORB')
      await page.screenshot({ path: info.outputPath('localized.png'), fullPage: true })
      await page.reload()
      await expect(page.getByText('12,840 TEST')).toBeVisible()
      await expect(page.locator('#network')).toContainText(atlas.name)
      await page.emulateMedia({ colorScheme: 'light' })
      await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    }
  )
})

test('restores an interrupted claim on the selected network without resubmission', async ({ page }) => {
  const ids: string[] = []
  let savedStatus = 'processing'
  let checks = 0
  await page.route('**/api/claim*', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      ids.push(request.postDataJSON().id)
      await route.abort('failed')
      return
    }
    expect(new URL(request.url()).searchParams.get('id')).toBe(ids[0])
    checks++
    await route.fulfill({
      json: {
        status: savedStatus,
        hash: savedStatus === 'processing' ? '' : '0x' + '1'.repeat(64),
        retryAt: Date.now() + 3600000
      }
    })
  })
  await page.goto('/')
  await page.locator('#network').click()
  await page.getByRole('option', { name: orbit.name }).click()
  await page.getByLabel('Wallet address').fill(randomRecipient(orbit))
  await page.getByRole('button', { name: 'Request tokens' }).click()
  await expect.poll(() => checks).toBeGreaterThan(0)
  await expect(page.getByRole('heading', { name: 'Checking request status…' })).toBeVisible()
  savedStatus = 'confirmed'
  await page.reload()
  await expectDescription(page, orbit)
  await expect(page.getByRole('heading', { name: 'Demo claim successful' })).toBeVisible()
  await expect(page.getByRole('timer')).toContainText('Next claim in')
  expect(ids).toHaveLength(1)
  await page.getByRole('button', { name: 'Back to faucet' }).click()
  await page.reload()
  await expectDescription(page, orbit)
  await expect(page.getByLabel('Wallet address')).toHaveValue('')
})

test('a manual retry rechecks the original UUID and keeps it when the first POST was lost', async ({
  page
}) => {
  const events: string[] = []
  await page.route('**/api/claim*', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      events.push('POST ' + request.postDataJSON().id)
      if (events.length === 1) return route.abort('failed')
      return route.fulfill({ json: { status: 'confirmed', hash: '1'.repeat(64) } })
    }
    events.push('GET ' + new URL(request.url()).searchParams.get('id'))
    return route.fulfill({ status: 404, json: { error: 'Request not found.' } })
  })
  await page.goto('/')
  await page.getByLabel('Wallet address').fill(randomRecipient(atlas))
  await page.getByRole('button', { name: 'Request tokens' }).click()
  const retry = page.getByRole('button', { name: 'Retry same request' })
  await expect(retry).toBeVisible()
  const id = events[0].slice(5)
  expect(events).toEqual(['POST ' + id, 'GET ' + id])
  await retry.click()
  await expect(page.getByRole('heading', { name: 'Demo claim successful' })).toBeVisible()
  expect(events).toEqual(['POST ' + id, 'GET ' + id, 'GET ' + id, 'POST ' + id])
})

test('manual and focus refresh restore availability after a top-up or RPC outage', async ({ page }) => {
  let state = 'low'
  await page.route('**/api/network*', (route) =>
    route.fulfill({
      json: {
        status: state,
        low: state === 'low',
        balance: state === 'low' ? '1' : '250',
        updatedAt: Date.now()
      }
    })
  )
  await page.goto('/')
  const action = page.getByRole('button', { name: 'Request tokens' })
  await expect(page.locator('form').getByRole('alert')).toContainText('low on funds')
  await expect(action).toBeDisabled()
  state = 'available'
  await page.getByRole('button', { name: 'Refresh balance' }).click()
  await expect(page.getByText('250 TEST')).toBeVisible()
  await expect(action).toBeEnabled()
  state = 'unavailable'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('form').getByRole('alert')).toContainText('Network unavailable')
  await expect(action).toBeDisabled()
  state = 'available'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(action).toBeEnabled()
})

test('an address cooldown expires and leaves other recipients available', async ({ page }) => {
  await page.route('**/api/claim', (route) =>
    route.fulfill({ status: 429, json: { code: 'address', error: 'Limit', retryAt: Date.now() + 2500 } })
  )
  await page.goto('/')
  const field = page.getByLabel('Wallet address')
  const submit = page.getByRole('button', { name: 'Request tokens' })
  await field.fill(randomRecipient(atlas))
  await submit.click()
  await expect(page.getByRole('timer')).toContainText('Try again in')
  await expect(submit).toBeDisabled()
  await field.fill(randomRecipient(atlas))
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(page.getByRole('timer')).toBeVisible()
  await expect(page.getByRole('timer')).toHaveCount(0)
  await expect(submit).toBeEnabled()
})
