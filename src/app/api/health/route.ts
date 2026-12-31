import { respond } from '@/server/http'
import { faucet } from '@/server/service'
export const dynamic = 'force-dynamic'
export function GET() {
  return respond(() => faucet().ready())
}
