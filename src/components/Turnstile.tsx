import { useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import { messages } from './messages'
import type { Site } from '@/config/schema'

declare global {
  interface Window {
    turnstile?: {
      render: (node: HTMLElement, options: Record<string, unknown>) => string
      remove: (id: string) => void
    }
  }
}
export function Turnstile({
  sitekey,
  onToken,
  language,
  mode
}: {
  sitekey: string
  onToken: (t: string) => void
  language: Site['language']
  mode: Site['colorMode']
}) {
  const element = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!ready || !element.current || !window.turnstile) return
    const id = window.turnstile.render(element.current, {
      sitekey,
      language: language === 'zh-CN' ? 'zh-cn' : language,
      theme: mode === 'system' ? 'auto' : mode,
      action: 'claim',
      size: 'flexible',
      callback: (v: string) => {
        setFailed(false)
        onToken(v)
      },
      'error-callback': () => {
        onToken('')
        setFailed(true)
      },
      'expired-callback': () => onToken('')
    })
    return () => {
      window.turnstile?.remove(id)
    }
  }, [ready, onToken, sitekey, language, mode])
  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)}
        onError={() => setFailed(true)}
      />
      <div ref={element} />
      {failed && <p role="alert">{messages[language].verifyFailed}</p>}
    </>
  )
}
