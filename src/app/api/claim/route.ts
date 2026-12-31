import { parseClaim, respond } from '@/server/http'
import { faucet } from '@/server/service'
export function POST(request: Request) {
  return respond(() => faucet().request(() => parseClaim(request), request.headers))
}
export function GET(request: Request) {
  return respond(() => faucet().status(new URL(request.url).searchParams.get('id') ?? ''))
}
