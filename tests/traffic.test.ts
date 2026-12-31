import { afterEach, describe, expect, it, vi } from 'vitest'
import { protectionSchema } from '../src/config/schema'
import { SigningQueue, Traffic } from '../src/server/traffic'

describe('Traffic', () => {
  it('shares the rolling minute limit by visitor key without charging rejected retries', () => {
    const traffic = new Traffic(protectionSchema.parse({ requestsPerMinute: 2 }))
    expect(traffic.admit('shared', 1000)).toBeUndefined()
    expect(traffic.admit('shared', 5000)).toBeUndefined()
    expect(traffic.admit('shared', 6000)).toBe(61000)
    expect(traffic.admit('other', 6000)).toBeUndefined()
    expect(traffic.admit('shared', 60999)).toBe(61000)
    expect(traffic.admit('shared', 61000)).toBeUndefined()
    expect(traffic.admit('shared', 61001)).toBe(65000)
    expect(traffic.admit('shared', 65000)).toBeUndefined()
  })

  it('expires old failures and preserves a fixed cooldown across bucket cleanup', () => {
    const traffic = new Traffic(
      protectionSchema.parse({ failuresPerMinute: 2, failureCooldownSeconds: 120 })
    )
    traffic.admit('shared', 0)
    traffic.failure('shared', 0)
    traffic.admit('shared', 55000)
    traffic.admit('shared', 60000)
    traffic.failure('shared', 60000)
    expect(traffic.admit('shared', 61000)).toBeUndefined()
    traffic.failure('shared', 61000)
    expect(traffic.admit('shared', 62000)).toBe(181000)
    traffic.failure('shared', 63000)
    expect(traffic.admit('other', 63000)).toBeUndefined()
    expect(traffic.admit('shared', 180999)).toBe(181000)
    expect(traffic.admit('shared', 181000)).toBeUndefined()
    traffic.failure('shared', 181000)
    expect(traffic.admit('shared', 181001)).toBeUndefined()
  })

  it('limits new keys at capacity and reclaims idle buckets', () => {
    const traffic = new Traffic(protectionSchema.parse({}))
    for (let i = 0; i < 10000; i++) traffic.admit(String(i), 0)
    expect(traffic.admit('new', 1)).toBe(30000)
    expect(traffic.admit('0', 1)).toBeUndefined()
    expect(traffic.admit('new', 30000)).toBe(60000)
    expect(traffic.admit('new', 60000)).toBeUndefined()
  })
})

describe('SigningQueue', () => {
  const busy = () => new Error('busy')

  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts the active signer toward capacity and rejects overflow without signing', async () => {
    const queue = new SigningQueue(protectionSchema.parse({ maxQueuePerChain: 2 }))
    const gate = Promise.withResolvers<void>()
    const active = queue.run(() => gate.promise, busy)
    const sign = vi.fn(async () => 'signed')
    const waiting = queue.run(sign, busy)
    await expect(queue.run(sign, busy)).rejects.toThrow('busy')
    expect(sign).not.toHaveBeenCalled()
    gate.resolve()
    await active
    await expect(waiting).resolves.toBe('signed')
    expect(sign).toHaveBeenCalledTimes(1)
  })

  it('drops an expired waiter immediately and never executes it after release', async () => {
    vi.useFakeTimers()
    const queue = new SigningQueue(
      protectionSchema.parse({ maxQueuePerChain: 2, maxQueueWaitSeconds: 1 })
    )
    const gate = Promise.withResolvers<void>()
    const active = queue.run(() => gate.promise, busy)
    const expired = vi.fn(async () => 'expired')
    const timeout = expect(queue.run(expired, busy)).rejects.toThrow('busy')
    await vi.advanceTimersByTimeAsync(999)
    await expect(queue.run(expired, busy)).rejects.toThrow('busy')
    await vi.advanceTimersByTimeAsync(1)
    await timeout
    const replacement = queue.run(async () => 'replacement', busy)
    gate.resolve()
    await active
    await expect(replacement).resolves.toBe('replacement')
    expect(expired).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('continues in order after failures and releases the signer once drained', async () => {
    const queue = new SigningQueue(protectionSchema.parse({ maxQueuePerChain: 3 }))
    const gate = Promise.withResolvers<void>()
    const active = queue.run(() => gate.promise, busy)
    const order: string[] = []
    const failed = queue.run(async () => {
      order.push('second')
      throw new Error('signing failed')
    }, busy)
    const next = queue.run(async () => order.push('third'), busy)
    expect(order).toEqual([])
    gate.reject(new Error('first failed'))
    await expect(active).rejects.toThrow('first failed')
    await expect(failed).rejects.toThrow('signing failed')
    await next
    expect(order).toEqual(['second', 'third'])
    await expect(queue.run(async () => 'new', busy)).resolves.toBe('new')
  })
})
