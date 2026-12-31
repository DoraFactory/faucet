import { z } from 'zod'
import { ClaimError } from './service'
const bodySchema = z.strictObject({
  id: z.uuid(),
  chain: z.string().max(40),
  address: z.string().trim().min(1).max(128),
  token: z.string().max(2048).optional()
})
export async function parseClaim(request: Request) {
  const headers = request.headers
  if (headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw new ClaimError('Expected JSON.', 415)
  if (headers.get('sec-fetch-site') === 'cross-site')
    throw new ClaimError('Cross-site submission blocked.', 403)
  const reader = request.body?.getReader()
  if (!reader) throw new ClaimError('Missing request body.')
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 4096) {
      await reader.cancel()
      throw new ClaimError('Request too large.', 413)
    }
    chunks.push(value)
  }
  try {
    return bodySchema.parse(JSON.parse(Buffer.concat(chunks).toString()))
  } catch {
    throw new ClaimError('Invalid request. Check the selected network and address.')
  }
}
export async function respond(run: () => Promise<unknown>) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  try {
    return Response.json(await run(), { headers })
  } catch (e) {
    const expected =
      e instanceof ClaimError || (e instanceof Error && e.name === 'FaucetClaimError' && 'code' in e)
    if (!expected)
      return Response.json(
        { error: 'Faucet unavailable. Please try again later.' },
        { status: 503, headers }
      )
    const { reason, retryAt } = e as ClaimError
    if (retryAt)
      headers.set('Retry-After', String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))))
    return Response.json(
      { error: e.message, code: reason, retryAt },
      { status: Number(e.code), headers }
    )
  }
}
