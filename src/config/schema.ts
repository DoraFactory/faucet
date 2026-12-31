import { z } from 'zod'
import { atomic } from './amount'

const text = z.string().trim().min(1).max(80)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const image = z.string().regex(/^\/branding\/[\w-]+\.(svg|png|ico|webp|jpe?g)$/i)
const url = z.url({ protocol: /^https$/ }).refine((v) => {
  if (!URL.canParse(v)) return false
  const u = new URL(v)
  return !u.username && !u.password
})
const link = url.or(z.literal('')).default('')
const yes = z.boolean().default(true)
const defaultTitle = 'Testnet Faucet'
const defaultDescription = 'Get {symbol} tokens for transactions on {network}.'
export const siteSchema = z
  .strictObject({
    name: text.default('Faucet'),
    title: text.default(defaultTitle),
    description: z.string().trim().min(1).max(240).default(defaultDescription),
    announcement: z.string().trim().max(300).default(''),
    language: z.enum(['en', 'zh-CN']).default('en'),
    colorMode: z.enum(['light', 'dark', 'system']).default('light'),
    refresh: z.strictObject({ balanceSeconds: z.int().min(15).max(600).default(60) }).prefault({}),
    logo: image.default('/branding/logo.svg'),
    favicon: image.default('/branding/logo.svg'),
    theme: z
      .strictObject({
        primary: color.default('#FF6600'),
        background: color.default('#F7F7F9'),
        surface: color.default('#FFFFFF'),
        text: color.default('#21212C'),
        border: color.default('#E4E4EA'),
        radius: z.int().min(0).max(40).default(20),
        success: color.default('#087854'),
        error: color.default('#BE123C')
      })
      .prefault({}),
    links: z
      .strictObject({ website: link, documentation: link, github: link, discord: link })
      .prefault({}),
    features: z
      .strictObject({
        showBalance: yes,
        showFaucetAddress: yes,
        showFooter: yes,
        rememberNetwork: yes,
        showClaimCountdown: yes,
        turnstile: yes
      })
      .prefault({})
  })
  .transform((site) => {
    if (site.language === 'zh-CN') {
      if (site.title === defaultTitle) site.title = '测试网水龙头'
      if (site.description === defaultDescription)
        site.description = '领取 {symbol}，用于在 {network} 上进行交易。'
    }
    return site
  })

const env = z.string().regex(/^(?!NEXT_PUBLIC_)[A-Z][A-Z0-9_]{1,79}$/)
const prefix = z.string().regex(/^[a-z][a-z0-9]{0,31}$/)
const integer = z.string().regex(/^[1-9]\d{0,39}$/)
const denom = z.string().regex(/^[a-zA-Z][\w.:/-]{0,127}$/)
const base = {
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  name: text,
  logo: image.optional(),
  chainId: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  rpc: url.refine((v) => URL.canParse(v) && !new URL(v).search && !new URL(v).hash).optional(),
  rpcEnv: env.optional(),
  explorer: url
    .refine(
      (v) => URL.canParse(v) && v.split('{hash}').length === 2 && !new URL(v).hostname.includes('{')
    )
    .optional(),
  token: z.strictObject({
    symbol: z.string().regex(/^[\w.-]{1,16}$/),
    denom,
    decimals: z.int().min(0).max(36)
  }),
  claim: z.strictObject({
    amount: text,
    cooldownHours: z.int().min(1).max(720),
    maxPerAddress: z.int().positive(),
    maxPerIp: z.int().positive(),
    dailyBudget: text,
    dailyFeeBudget: z
      .string()
      .regex(/^[1-9]\d{0,77}$/)
      .optional(),
    minimumReserve: text.optional(),
    lowBalanceThreshold: text.optional()
  })
}
const evm = {
  ...base,
  chainId: integer.refine((id) => Number.isSafeInteger(Number(id))),
  maxGas: z.int().min(21000).default(100000),
  maxFeePerGas: integer.default('100000000000'),
  confirmations: z.int().min(1).max(512).optional(),
  wallet: z.strictObject({ privateKeyEnv: env })
}
const chainSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      ...base,
      type: z.literal('cosmos'),
      addressPrefix: prefix,
      fee: z.strictObject({ amount: integer.or(z.literal('0')), denom, gas: integer }),
      wallet: z.strictObject({
        mnemonicEnv: env,
        hdPath: z
          .string()
          .regex(/^m(\/\d+'?){3,10}$/)
          .default("m/44'/118'/0'/0/0")
      })
    }),
    z.strictObject({ ...evm, type: z.literal('evm') }),
    z.strictObject({ ...evm, type: z.literal('ethermint'), addressPrefix: prefix })
  ])
  .superRefine((chain, ctx) => {
    if (Boolean(chain.rpc) === Boolean(chain.rpcEnv))
      ctx.addIssue({ code: 'custom', message: 'Choose exactly one RPC source', path: ['rpc'] })
    try {
      const units = (value: string) => atomic(value, chain.token.decimals)
      if (units(chain.claim.amount) > units(chain.claim.dailyBudget)) throw Error()
      const { dailyFeeBudget, minimumReserve, lowBalanceThreshold } = chain.claim
      if (minimumReserve && minimumReserve !== '0') units(minimumReserve)
      if (lowBalanceThreshold && lowBalanceThreshold !== '0') units(lowBalanceThreshold)
      if (dailyFeeBudget && chain.type === 'cosmos' && BigInt(dailyFeeBudget) < BigInt(chain.fee.amount))
        throw Error()
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid amount, precision or budget', path: ['claim'] })
    }
  })
export type Chain = z.infer<typeof chainSchema>
export type Site = z.infer<typeof siteSchema>
export const protectionSchema = z.strictObject({
  requestsPerMinute: z.int().min(1).max(6000).default(30),
  failuresPerMinute: z.int().min(1).max(1000).default(8),
  failureCooldownSeconds: z.int().min(1).max(3600).default(120),
  maxQueuePerChain: z.int().min(1).max(100).default(12),
  maxQueueWaitSeconds: z.int().min(1).max(120).default(25),
  checkIntervalSeconds: z.int().min(10).max(120).default(30),
  staleBlockSeconds: z.int().min(30).max(3600).default(180),
  pendingAlertSeconds: z.int().min(30).max(86400).default(300)
})
export type Protection = z.infer<typeof protectionSchema>
export const networksSchema = z
  .strictObject({
    chains: z.array(chainSchema).min(1).max(40),
    protection: protectionSchema.prefault({})
  })
  .superRefine(({ chains, protection }, ctx) => {
    if (chains.every((chain) => chain.enabled === false))
      ctx.addIssue({ code: 'custom', message: 'Enable at least one network', path: ['chains'] })
    if (protection.staleBlockSeconds <= protection.checkIntervalSeconds)
      ctx.addIssue({
        code: 'custom',
        message: 'Stale interval must exceed probe interval',
        path: ['protection', 'staleBlockSeconds']
      })
    const ids = new Set<string>()
    const networks = new Set<string>()
    for (const [index, c] of chains.entries()) {
      const key = (c.type === 'cosmos' ? 'cosmos:' : 'evm:') + c.chainId
      if (ids.has(c.id) || networks.has(key))
        ctx.addIssue({ code: 'custom', message: 'Duplicate network', path: ['chains', index, 'id'] })
      ids.add(c.id)
      networks.add(key)
    }
  })
