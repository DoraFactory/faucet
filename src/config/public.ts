import type { Site } from './schema'

export interface Network {
  id: string
  name: string
  paused: boolean
  logo?: string
  symbol: string
  amount: string
  hours: number
  limit: number
  hint: string
  explorer?: string
}

export function networkDescription(template: string, network: Pick<Network, 'symbol' | 'name'>) {
  return template.replace(/\{symbol\}|\{network\}/g, (field) =>
    field === '{symbol}' ? network.symbol : network.name
  )
}

export interface FaucetConfig {
  site: Site
  networks: Network[]
  mock: boolean
  paused: boolean
  turnstile: string | null
}
export type NetworkStatus = 'available' | 'low' | 'maintenance' | 'unavailable' | 'pending' | 'budget'
export type AccountInfo = {
  address?: string
  balance?: string
  low?: boolean
  status?: NetworkStatus
  warning?: boolean
  updatedAt?: number
  retryAt?: number
}
export type Transaction = {
  status: 'confirmed' | 'failed' | 'pending' | 'processing'
  hash: string
  retryAt?: number
}
