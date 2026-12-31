import '@fontsource-variable/public-sans'
import '@fontsource-variable/fira-code'
import './global.scss'
import { connection } from 'next/server'
import { faucet } from '@/server/service'

export default async function Layout({ children }: { children: React.ReactNode }) {
  await connection()
  return (
    <html lang={faucet().settings.site.language}>
      <body>{children}</body>
    </html>
  )
}
