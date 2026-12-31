import type { Metadata } from 'next'
import { faucet } from '@/server/service'
import { FaucetPage } from '@/components/FaucetPage'
export const dynamic = 'force-dynamic'
export function generateMetadata(): Metadata {
  const { title, favicon } = faucet().settings.site
  return { title, icons: { icon: favicon } }
}
export default function Page() {
  return <FaucetPage config={faucet().publicConfig()} />
}
