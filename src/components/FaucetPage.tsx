'use client'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  Clipboard,
  Clock3,
  Coins,
  Copy,
  ExternalLink,
  Info,
  Layers,
  LoaderCircle,
  RotateCw,
  Wallet,
  X
} from 'lucide-react'
import { networkDescription, type FaucetConfig, type Network } from '@/config/public'
import { Flow } from './Flow'
import { themeVars } from './theme'
import { Turnstile } from './Turnstile'
import { messages, type Messages } from './messages'
import { recipientShape, useAccount, useClaim, useCurrentNetwork } from './useFaucet'
import s from './faucet.module.scss'

function short(value: string) {
  return value.slice(0, 7) + '…' + value.slice(-5)
}

function CopyButton({ value, label, copied }: { value: string; label: string; copied: string }) {
  const [state, set] = useState<'idle' | 'copied' | 'manual'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const id = setTimeout(() => set('idle'), 1800)
    return () => clearTimeout(id)
  }, [state])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      set('copied')
    } catch {
      set('manual')
    }
  }
  if (state === 'manual')
    return (
      <input aria-label={label} readOnly value={value} autoFocus onFocus={(e) => e.target.select()} />
    )
  return (
    <button type="button" className={s.copy} onClick={copy} title={value} aria-label={label}>
      <span aria-live="polite">{state === 'copied' ? copied : short(value)}</span>
      {state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

function NetworkPicker({
  networks,
  current,
  choose,
  disabled,
  t
}: {
  networks: Network[]
  current: Network
  choose: (id: string) => void
  disabled: boolean
  t: Messages
}) {
  const [open, setOpen] = useState(false)
  const group = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const index = networks.findIndex((n) => n.id === current.id)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!group.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    ;(options.current?.children[index] as HTMLElement)?.focus({ preventScroll: true })
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, index])
  const item = (n: Network, i: number) => (
    <>
      {n.logo ? (
        <img src={n.logo} width="26" height="26" alt="" />
      ) : (
        <span className={s.networkIcon} data-color={i % 3}>
          <Layers size={17} strokeWidth={2.1} />
        </span>
      )}
      <span>{n.name}</span>
    </>
  )
  if (networks.length === 1) return <div className={s.single}>{item(current, index)}</div>
  return (
    <div
      ref={group}
      className={s.group}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false)
          trigger.current?.focus()
        }
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault()
          if (!open) {
            setOpen(true)
            return
          }
          const buttons = Array.from(options.current!.querySelectorAll('button'))
          const position = buttons.indexOf(document.activeElement as HTMLButtonElement)
          buttons[
            (position + buttons.length + (e.key === 'ArrowDown' ? 1 : -1)) % buttons.length
          ].focus()
        }
      }}
    >
      <label id="network-label" htmlFor="network">
        {t.network}
      </label>
      <button
        type="button"
        className={s.select}
        ref={trigger}
        disabled={disabled}
        id="network"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? 'networks' : undefined}
        onClick={() => setOpen(!open)}
      >
        {item(current, index)}
        <ChevronDown size={19} />
      </button>
      {open && (
        <div
          ref={options}
          className={s.options}
          role="listbox"
          aria-labelledby="network-label"
          id="networks"
        >
          {networks.map((n, i) => (
            <button
              type="button"
              role="option"
              key={n.id}
              aria-selected={n.id === current.id}
              onClick={() => {
                choose(n.id)
                setOpen(false)
                trigger.current?.focus()
              }}
            >
              {item(n, i)}
              {current.id === n.id && <Check size={17} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Account({
  account,
  symbol,
  refresh,
  loading,
  t
}: ReturnType<typeof useAccount> & { symbol: string; t: Messages }) {
  const [whole, part] = account?.balance?.split('.') ?? []
  const formatted = whole?.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? '.' + part : '')
  return (
    <div className={s.stats}>
      {!account ? account === null ? <span>{t.loadFailed}</span> : t.loading : null}
      {account?.balance && (
        <div className={s.funds}>
          <span>
            <Wallet size={16} />
            {t.balance}{' '}
            <b>
              {formatted} {symbol}
            </b>
          </span>
          {account.updatedAt && (
            <small>
              {t.updated} {new Date(account.updatedAt).toLocaleTimeString([], { hour12: false })}
            </small>
          )}
        </div>
      )}
      {account?.address && (
        <CopyButton
          label={t.copyAddress}
          copied={t.copied}
          key={account.address}
          value={account.address}
        />
      )}
      {account !== undefined && (
        <button
          type="button"
          className={s.refresh}
          disabled={loading}
          aria-label={t.refresh}
          title={t.refresh}
          onClick={refresh}
        >
          <RotateCw size={15} className={loading ? s.spinner : ''} />
        </button>
      )}
    </div>
  )
}
function Countdown({ until, label, done }: { until: number; label: string; done?: () => void }) {
  const [now, set] = useState(Date.now)
  const latest = useRef(done)
  useEffect(() => {
    latest.current = done
  }, [done])
  useEffect(() => {
    const tick = () => {
      const time = Date.now()
      set(time)
      if (time >= until) {
        clearInterval(timer)
        latest.current?.()
      }
    }
    const timer = window.setInterval(tick, 1000)
    tick()
    return () => window.clearInterval(timer)
  }, [until])
  const left = Math.ceil((until - now) / 1000)
  if (left <= 0) return null
  const units = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
  return (
    <span className={s.countdown} role="timer">
      {label} {units.map((n) => String(n).padStart(2, '0')).join(':')}
    </span>
  )
}

function ClaimCard({
  config,
  current,
  choose
}: {
  config: FaucetConfig
  current: Network
  choose: (id: string) => void
}) {
  const { networks, site, mock, paused, turnstile } = config
  const { features } = site
  const t = messages[site.language]
  const accountState = useAccount(current.id, site.refresh.balanceSeconds)
  const { account, refresh, loading } = accountState
  const claim = useClaim(current, mock, t, refresh)
  const { entry, result, error, warn, busy, settled } = claim
  const [address, setAddress] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const stats = features.showBalance || features.showFaucetAddress

  function editAddress(value: string) {
    const next = value.trim()
    if (/\s/.test(next) || /^(?:0x)?[a-f0-9]{64}$/i.test(next) || next.length > 128) {
      setAddress('')
      warn({ text: t.private })
      return
    }
    setAddress(next)
    warn(null)
  }
  async function paste() {
    try {
      editAddress(await navigator.clipboard.readText())
    } catch {
      warn({ text: t.pasteFailed })
    }
    input.current?.focus()
  }
  const unavailable = account === null || account?.status === 'unavailable'
  const notice =
    paused || current.paused || account?.status === 'maintenance'
      ? t.errors.paused
      : unavailable
        ? t.errors.unavailable
        : account?.low || account?.status === 'low'
          ? t.errors.funds
          : account?.status === 'budget'
            ? t.errors.budget
            : account?.status === 'pending'
              ? t.errors.busy
              : ''
  const mustWait = !!(error?.retryAt && error.retryAt > Date.now() && features.showClaimCountdown)
  const disabled = busy || !!notice || mustWait || !!(turnstile && !claim.token)
  function submit() {
    if (disabled) return
    if (!entry && !recipientShape(address, current)) {
      warn({ text: address ? t.invalid : t.empty })
      input.current?.focus()
      return
    }
    void claim.submit(address)
  }
  const retryAt = notice ? account?.retryAt : error?.retryAt
  const actions = (
    <>
      {turnstile && (
        <Turnstile
          key={claim.reset}
          sitekey={turnstile}
          onToken={claim.setToken}
          language={site.language}
          mode={site.colorMode}
        />
      )}
      {(notice || error) && (
        <div className={s.error}>
          <p role="alert">{notice || error?.text}</p>
          {features.showClaimCountdown && retryAt && (
            <Countdown
              label={t.retryIn}
              until={retryAt}
              done={() => {
                warn(null)
                void refresh()
              }}
            />
          )}
          {notice && !stats && !paused && !current.paused && (
            <button type="button" disabled={loading} onClick={refresh}>
              {t.retry}
            </button>
          )}
        </div>
      )}
      {!notice && account?.warning && <p className={s.warning}>{t.warning}</p>}
      <button className={s.primary} type="submit" disabled={disabled}>
        {busy ? (
          <>
            <LoaderCircle className={s.spinner} size={18} />
            {t.sending}
          </>
        ) : (
          <>
            {entry ? t.retryOriginal : t.request}
            <ArrowRight size={19} />
          </>
        )}
      </button>
    </>
  )
  const hash = result?.hash || entry?.hash
  const hint =
    claim.state === 'offline' ? t.lookupFailed : claim.state === 'missing' && !hash ? t.noReceipt : ''
  return (
    <section className={s.card} aria-label={t.faucet}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <NetworkPicker networks={networks} current={current} choose={choose} disabled={busy} t={t} />
        {entry ? (
          <>
            <div className={s.result} data-state={settled ? result?.status : 'pending'} role="status">
              {!settled ? (
                <LoaderCircle className={s.spinner} />
              ) : result?.status === 'confirmed' ? (
                <CircleCheck />
              ) : (
                <Info />
              )}
              <h2>
                {!settled
                  ? hash
                    ? t.pending
                    : t.checking
                  : result?.status === 'failed'
                    ? t.failed
                    : mock
                      ? t.simulated
                      : t.confirmed}
              </h2>
              <p>
                {result?.status === 'failed'
                  ? t.notSent
                  : result?.status === 'confirmed' && mock
                    ? t.demoReceipt(entry.amount)
                    : t.receipt(entry.amount, short(entry.address))}
              </p>
              {hash && (
                <>
                  <div>
                    {mock ? t.demoHash : t.transaction}{' '}
                    <CopyButton label={t.copyHash} copied={t.copied} value={hash} />
                  </div>
                  {current.explorer && (
                    <a
                      href={current.explorer.replace('{hash}', hash)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t.view}
                      <ExternalLink size={15} />
                    </a>
                  )}
                </>
              )}
              {settled && result?.retryAt && features.showClaimCountdown && (
                <Countdown label={t.nextClaim} until={result.retryAt} />
              )}
              {!settled && hint && <p>{hint}</p>}
              {settled && (
                <button
                  type="button"
                  className={s.primary}
                  onClick={() => {
                    claim.forget()
                    setAddress('')
                  }}
                >
                  {t.back}
                </button>
              )}
            </div>
            {claim.canRetry && actions}
            {!settled && !busy && claim.state === 'missing' && (
              <button
                type="button"
                className={s.dismiss}
                onClick={() => {
                  if (window.confirm(t.forgetWarning)) {
                    claim.forget()
                    setAddress('')
                  }
                }}
              >
                {t.forget}
              </button>
            )}
          </>
        ) : (
          <>
            <div className={s.group}>
              <label htmlFor="address">{t.wallet}</label>
              <div className={s.field}>
                <input
                  ref={input}
                  id="address"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  maxLength={128}
                  placeholder={t.placeholder(current.hint)}
                  disabled={busy}
                  value={address}
                  onChange={(e) => editAddress(e.target.value)}
                />
                {address ? (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t.clear}
                    onClick={() => {
                      editAddress('')
                      input.current?.focus()
                    }}
                  >
                    <X size={16} />
                  </button>
                ) : (
                  <button type="button" disabled={busy} aria-label={t.paste} onClick={paste}>
                    <Clipboard size={15} />
                    {t.paste}
                  </button>
                )}
              </div>
            </div>
            <dl className={s.summary}>
              <div>
                <dt>
                  <Coins />
                  {t.receives}
                </dt>
                <dd>
                  {current.amount} {current.symbol}
                </dd>
              </div>
              <div>
                <dt>
                  <Clock3 />
                  {t.limit}
                </dt>
                <dd>{t.helpText(current)}</dd>
              </div>
            </dl>
            {actions}
          </>
        )}
      </form>
      {stats && <Account {...accountState} symbol={current.symbol} t={t} />}
    </section>
  )
}

export function FaucetPage({ config }: { config: FaucetConfig }) {
  const { networks, site, mock } = config
  const [current, choose] = useCurrentNetwork(config)
  const t = messages[site.language]
  const description = networkDescription(site.description, current)
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <div
      className={s.page}
      lang={site.language}
      data-mode={site.colorMode}
      style={themeVars(site) as CSSProperties}
    >
      <meta name="description" content={description} />
      <header className={s.header}>
        <div className={s.bar}>
          <a className={s.brand} href={site.links.website || '/'}>
            <img src={site.logo} alt="" />
            {site.name}
          </a>
          <nav>
            {mock && <span className={s.badge}>{t.demo}</span>}
            <button aria-label={t.help} onClick={() => dialog.current?.showModal()}>
              <CircleHelp size={18} />
              {t.help}
            </button>
          </nav>
        </div>
      </header>
      <main className={s.main}>
        <div className={s.flow}>
          <Flow />
        </div>
        <div className={s.center}>
          <h1>{site.title}</h1>
          <p className={s.intro}>{description}</p>
          {site.announcement && (
            <aside className={s.announcement}>
              <Info size={16} />
              {site.announcement}
            </aside>
          )}
          <ClaimCard key={current.id} config={config} current={current} choose={choose} />
          {site.features.showFooter && (
            <footer className={s.footer}>
              <p>
                <Info size={15} />
                {mock ? t.welcome : t.footer}
              </p>
              <div>
                {Object.entries(site.links)
                  .filter(([k, v]) => k !== 'website' && v)
                  .map(([k, v]) => (
                    <a href={v} key={k} rel="noopener noreferrer" target="_blank">
                      {k === 'github' ? 'GitHub' : k === 'documentation' ? t.docs : 'Discord'}{' '}
                      <ArrowUpRight size={14} />
                    </a>
                  ))}
              </div>
            </footer>
          )}
        </div>
      </main>
      <dialog
        className={s.help}
        ref={dialog}
        aria-label={t.help}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close()
        }}
      >
        <article>
          <button aria-label={t.close} onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
          <h2>{t.help}</h2>
          <ol>
            <li>{networks.length > 1 ? t.choose : t.switchTo(current.name)}</li>
            <li>{t.enter}</li>
            <li>
              {t.claim(current.amount + ' ' + current.symbol)}
              {mock ? t.helpDemo : t.track}
            </li>
          </ol>
          <p>{t.privacy}</p>
        </article>
      </dialog>
    </div>
  )
}
