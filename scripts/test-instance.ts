import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { renderToStaticMarkup } from 'react-dom/server'
import { networkDescription } from '../src/config/public'
import { networksSchema, siteSchema } from '../src/config/schema'

const host = '127.0.0.1'
const cwd = resolve('.next/standalone')
let stage = 'reading config/site.json and config/chains.json'

async function smoke() {
  const site = siteSchema.parse(JSON.parse(readFileSync('config/site.json', 'utf8')))
  const { chains: configured } = networksSchema.parse(
    JSON.parse(readFileSync('config/chains.json', 'utf8'))
  )
  const chains = configured.filter((chain) => chain.enabled !== false)
  stage = 'checking for a clean standalone build (run pnpm build without .env files)'
  const files = readdirSync(cwd)
  assert(files.includes('server.js') && !files.some((name) => /^\.env($|\.)/.test(name)))

  stage = 'starting the local mock server'
  const probe = createServer().listen(0, host)
  await once(probe, 'listening')
  const address = probe.address()
  assert(address && typeof address === 'object')
  probe.close()
  const base = `http://${host}:${address.port}`
  // Bypass the operator's start script and pass only explicit mock settings.
  const child = spawn(process.execPath, ['server.js'], {
    cwd,
    stdio: 'ignore',
    env: {
      HOSTNAME: host,
      PORT: String(address.port),
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      FAUCET_CONFIG_DIR: resolve('config'),
      FAUCET_USE_EXAMPLES: 'false',
      FAUCET_MODE: 'mock',
      FAUCET_PAUSED: 'true'
    }
  })
  await once(child, 'spawn')
  const signal = AbortSignal.timeout(30_000)
  const get = (path: string) => fetch(base + path, { signal, redirect: 'error' })
  try {
    stage = 'checking process and network readiness'
    while (true) {
      signal.throwIfAborted()
      assert(child.exitCode === null && child.signalCode === null)
      const response = await get('/api/health').catch(() => undefined)
      if (response) {
        const health = await response.json()
        assert(response.ok && health.ok && health.degraded)
        assert.deepEqual(
          health.networks.map((entry: { id: string }) => entry.id),
          chains.map((chain) => chain.id)
        )
        assert(health.networks.every((entry: { status: string }) => entry.status === 'maintenance'))
        assert((await get('/api/live')).ok)
        break
      }
      await delay(150)
    }
    stage = 'checking the mock page and branding'
    const page = await get('/')
    assert(page.ok)
    const html = await page.text()
    const first = chains[0]
    const subtitle = networkDescription(site.description, {
      name: first.name,
      symbol: first.token.symbol
    })
    assert(
      html.includes(site.language === 'zh-CN' ? '>演示模式<' : '>Demo mode<') &&
        html.includes(`src="${site.logo}"`)
    )
    assert(html.includes(`>${renderToStaticMarkup(site.title)}<`))
    assert(html.includes(`>${renderToStaticMarkup(first.name)}<`))
    assert.equal(html.includes('id="network"'), chains.length > 1)
    assert(html.includes(`name="description" content="${renderToStaticMarkup(subtitle)}"`))
    if (site.announcement) assert(html.includes(renderToStaticMarkup(site.announcement)))
    for (const disabled of configured.filter((chain) => chain.enabled === false)) {
      assert.equal((await get('/api/network?chain=' + encodeURIComponent(disabled.id))).status, 404)
    }
    for (const [index, chain] of chains.entries()) {
      stage = `checking networks[${index}] and its account visibility`
      const result = await get('/api/network?chain=' + encodeURIComponent(chain.id))
      assert(result.ok)
      const info = await result.json()
      assert.equal(Object.hasOwn(info, 'address'), site.features.showFaucetAddress)
      assert.equal(Object.hasOwn(info, 'balance'), site.features.showBalance)
    }
    console.log(`Instance smoke test passed for ${chains.length} network(s) in paused mock mode.`)
  } finally {
    child.kill()
  }
}

smoke().catch(() => {
  console.error('Instance smoke test failed while ' + stage + '.')
  process.exitCode = 1
})
