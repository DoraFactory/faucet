import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import networks from '../config/chains.example.json'
import { GET as lookup, POST as claim } from '../src/app/api/claim/route'
import { GET as health } from '../src/app/api/health/route'
import { GET as account } from '../src/app/api/network/route'
import { networksSchema, siteSchema } from '../src/config/schema'
import { parseClaim, respond } from '../src/server/http'
import * as service from '../src/server/service'
import { randomRecipient } from './recipient'

const url = 'https://faucet.example.test/api/claim'
const valid = { id: randomUUID(), chain: 'demo', address: 'receiver' }
function request(body: string | null, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
  })
}

describe('claim HTTP boundary', () => {
  it('accepts a trimmed address and no unapproved claim parameters', async () => {
    const body = JSON.stringify({ ...valid, address: '  receiver   ' })
    expect(await parseClaim(request(body))).toEqual(valid)
    for (const fields of [
      { amount: '10000' },
      { fee: 0 },
      { id: 'user-input' },
      { address: ' ' },
      { address: 'a'.repeat(129) },
      { chain: 'a'.repeat(41) },
      { token: 'z'.repeat(2049) }
    ]) {
      await expect(parseClaim(request(JSON.stringify({ ...valid, ...fields })))).rejects.toMatchObject({
        code: 400
      })
    }
  })

  it('blocks cross-site submissions and rejects missing, malformed, non-JSON and oversized payloads', async () => {
    const body = JSON.stringify(valid)
    await expect(parseClaim(request(body, { 'sec-fetch-site': 'cross-site' }))).rejects.toMatchObject({
      code: 403
    })
    await expect(parseClaim(request(body, { 'content-type': 'text/plain' }))).rejects.toMatchObject({
      code: 415
    })
    for (const raw of [null, '', '{', 'null', '[]']) {
      await expect(parseClaim(request(raw))).rejects.toMatchObject({ code: 400 })
    }
    // Enforce byte count, even if the client supplies an incorrect Content-Length.
    await expect(
      parseClaim(request('测'.repeat(1400), { 'content-length': '1' }))
    ).rejects.toMatchObject({ code: 413 })
  })

  it('sends sanitized uncacheable failures without backend diagnostics', async () => {
    const failure = new Error('private RPC diagnostics')
    const response = await respond(async () => {
      throw failure
    })
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).not.toContain(failure.message)
    const limited = await respond(async () => {
      throw new service.ClaimError('Please wait', 429)
    })
    expect(limited.status).toBe(429)
    expect(await limited.json()).toEqual({ error: 'Please wait' })
  })

  it('uses the mock API to submit, poll and recover the same receipt on replay while GET stays read-only', async () => {
    const { chains } = networksSchema.parse(networks)
    const instance = new service.Faucet({
      site: siteSchema.parse({}),
      chains,
      mock: true,
      paused: false,
      database: ':memory:',
      railway: false,
      turnstile: null
    })
    const getFaucet = vi.spyOn(service, 'faucet').mockReturnValue(instance)
    try {
      expect(await (await health()).json()).toMatchObject({ ok: true, degraded: false })
      const network = instance.publicConfig().networks[0]
      const info = await account(
        new Request('https://faucet.example.test/api/network?chain=' + network.id)
      )
      expect(info.status).toBe(200)
      expect(await info.json()).toMatchObject({
        balance: expect.any(String),
        address: expect.any(String)
      })
      const body = JSON.stringify({ ...valid, chain: network.id, address: randomRecipient(chains[0]) })
      const poll = () => lookup(new Request(url + '?id=' + valid.id))
      expect((await poll()).status).toBe(404)
      const first = await claim(request(body))
      expect(first.status).toBe(200)
      expect(first.headers.get('cache-control')).toBe('no-store')
      const result = await first.json()
      expect(result).toMatchObject({
        status: 'confirmed',
        hash: expect.any(String),
        retryAt: expect.any(Number)
      })
      expect(await (await poll()).json()).toEqual(result)
      expect(await (await claim(request(body))).json()).toEqual(result)
      const other = { ...JSON.parse(body), address: randomRecipient(chains[0]) }
      expect((await claim(request(JSON.stringify(other)))).status).toBe(409)
      const limited = await claim(request(JSON.stringify({ ...JSON.parse(body), id: randomUUID() })))
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toBeTruthy()
      expect(await limited.json()).toMatchObject({ code: 'address', retryAt: result.retryAt })
      expect(await (await poll()).json()).toEqual(result)
    } finally {
      getFaucet.mockRestore()
      instance.close()
    }
  })
})
