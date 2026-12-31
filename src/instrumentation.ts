export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { faucet } = await import('./server/service')
    try {
      faucet().start()
    } catch {
      const message =
        'Faucet startup blocked. Check configuration, storage, RPC identity and signing credentials.'
      if (process.env.NODE_ENV === 'production') {
        console.error(message)
        process.exit(1)
      }
      throw new Error(message)
    }
  }
}
