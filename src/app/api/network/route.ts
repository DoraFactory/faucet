import { respond } from '@/server/http'
import { faucet } from '@/server/service'
export function GET(request: Request) {
  return respond(() => faucet().account(new URL(request.url).searchParams.get('chain') ?? ''))
}
