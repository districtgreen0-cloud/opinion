import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import CyberGlobe from './CyberGlobe'
import { disconnectWallet, SOLFLARE_ICON } from '../lib/wallet'
import { short } from '../lib/format'
import { Avatar, Ticker, Icon } from './bits'
import Logo from './Logo'
import { inboxCount, useEvents, useInbox } from '../lib/userEvents'


export default function TopBar() {
  const city = useStore((s) => s.city)
  const goWorld = useStore((s) => s.goWorld)
  const entered = useStore((s) => s.entered)
  const me = useStore((s) => s.me)
  const requests = useStore((s) => Object.values(s.friendLinks).filter((l) => l.status === 'incoming').length)
  const setTab = useStore((s) => s.setTab)
  const [cityOpen, setCityOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  // close like any menu: outside tap, Escape, or when the city changes
  useEffect(() => {
    if (!cityOpen) return
    const down = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node)) setCityOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setCityOpen(false) }
    addEventListener('pointerdown', down, true)
    addEventListener('keydown', key)
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key) }
  }, [cityOpen])
  useEffect(() => setCityOpen(false), [city.name, entered])

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-2 p-3 md:p-4">
      <div className="pointer-events-auto flex items-center gap-2">
        <div className="glass flex h-11 items-center gap-2 rounded-2xl pr-1 pl-3 sm:gap-3 sm:pr-2 sm:pl-4">
          <Logo size={17} intro />
          <span className="h-4 w-px bg-white/10" />
          <div className="relative" ref={menu}>
            <button onClick={() => setCityOpen((o) => !o)} className="flex items-center gap-1.5 rounded-xl px-2 py-1 text-[13px] whitespace-nowrap text-white/80 hover:bg-white/5" aria-expanded={cityOpen} aria-label={entered ? `City: ${city.name}` : 'World view'}>
              {entered ? <span className="max-w-[92px] truncate sm:max-w-[160px]">{city.name}</span> : (
                <>
                  <CyberGlobe size={20} /> <span className="hidden min-[400px]:inline">World</span>
                </>
              )}
              <Icon name="chevronDown" className={`h-3 w-3 text-fog transition-transform ${cityOpen ? 'rotate-180' : ''}`} />
            </button>
            {cityOpen && (
              <div className="glass-strong pop-solid absolute top-11 left-0 w-60 overflow-hidden rounded-2xl p-1.5 animate-[toast_.35s_var(--ease-expo)]" role="menu">
                <button
                  onClick={() => {
                    goWorld()
                    setCityOpen(false)
                  }}
                  role="menuitem"
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-white/5 ${entered ? '' : 'bg-white/5'}`}
                >
                  <CyberGlobe size={20} />
                  <span className="min-w-0">
                    <span className="block text-[13px] leading-tight text-white">World view</span>
                    <span className="block text-[11px] leading-tight text-fog">Zoom out to the world map</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
        <Stats />
      </div>

      <div className="pointer-events-auto flex items-center gap-1 sm:gap-2">
        <EarnButton />
        <CalendarButton />
        <ThemeCube />
        <AuthButton />
        <button onClick={() => setTab('account')} className="glass-btn relative grid h-[34px] w-[34px] shrink-0 place-items-center !rounded-xl !p-0 sm:h-11 sm:w-11 sm:!rounded-2xl" aria-label={requests ? `Account · ${requests} friend request${requests > 1 ? 's' : ''}` : 'Account'}>
          <Avatar id={me.avatar} handle={me.handle} size={28} />
          {requests > 0 && <span className="num absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#14f195] px-1 text-[10px] font-bold text-black shadow-[0_0_10px_#14f195]">{requests}</span>}
        </button>
      </div>
    </div>
  )
}

function Stats() {
  const points = useStore((s) => s.points)
  const visited = useStore((s) => s.visited.length)
  const coverage = Math.min(100, (visited / 4921) * 100) // 4921 = res-11 hexes in a k=40 disk ≈ your district
  return (
    <div className="glass hidden h-11 items-center gap-4 rounded-2xl px-4 lg:flex">
      <Stat label="pts" value={<Ticker value={points} />} />
      <Stat label="hexes" value={<Ticker value={visited} />} />
      <Stat label="coverage" value={<><Ticker value={coverage} decimals={1} />%</>} />
    </div>
  )
}
function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="num text-[15px] font-semibold text-white">{value}</span>
      <span className="text-[10px] tracking-[0.16em] text-fog uppercase">{label}</span>
    </div>
  )
}

/** Earn mode entry: off → "Earn"; on → points ticking; paused → dim. Opens the consent / My data sheet. */
function EarnButton() {
  const consent = useStore((s) => s.earnConsent)
  const paused = useStore((s) => s.earnPaused)
  const pts = useStore((s) => s.earnPoints)
  const open = useStore((s) => s.setEarnOpen)
  const on = !!consent && !paused
  return (
    <button
      onClick={() => open(true)}
      className={`glass-btn flex h-[34px] min-w-[34px] items-center justify-center gap-2 !rounded-xl !px-2 !py-0 text-[12px] font-medium sm:h-11 sm:!rounded-2xl sm:!px-3.5 ${on ? '!border-[#14f195]/40' : ''}`}
      aria-label={consent ? (paused ? 'Earn mode paused · open my data' : `Earning · ${pts} points · open my data`) : 'Earn: opt in to share data for rewards'}
      title={consent ? (paused ? 'Earn paused' : 'Earn on · My data') : 'Earn · opt-in'}
    >
      <span className="relative grid place-items-center sm:hidden">
        <Icon name="gift" className="h-[17px] w-[17px]" />
        {consent && <span className="absolute -top-0.5 -right-1 h-1.5 w-1.5 rounded-full" style={{ background: on ? '#14f195' : '#aa8', boxShadow: on ? '0 0 6px #14f195' : 'none' }} />}
      </span>
      <span className="live-dot hidden sm:inline-block" style={on ? { background: '#14f195', boxShadow: '0 0 10px #14f195' } : { background: paused ? '#aa8' : '#555', boxShadow: 'none', animation: 'none' }} />
      <span className="hidden whitespace-nowrap sm:inline">{consent ? (paused ? 'Earn paused' : <>Earning · <span className="num">{pts.toLocaleString()}</span></>) : 'Earn'}</span>
    </button>
  )
}

/** One entry point: signed out → "Sign in / Sign up" (wallet, Google or email inside). Wallet connected → its pill. */
function AuthButton() {
  const account = useStore((s) => s.account)
  const wallet = useStore((s) => s.wallet)
  const open = useStore((s) => s.setAuthOpen)
  if (wallet) return <WalletPill />
  if (account) return null // signed in: the avatar button opens the account
  return (
    <button onClick={() => open(true)} className="btn-black flex h-[34px] min-w-[34px] shrink-0 items-center justify-center gap-2 !rounded-xl !px-2 !py-0 text-[13px] sm:h-11 sm:min-w-11 sm:!rounded-2xl sm:!px-3" aria-label="Sign in or sign up">
      <Icon name="user" className="h-[18px] w-[18px] sm:h-4 sm:w-4" />
      <span className="hidden whitespace-nowrap sm:inline">Sign in / Sign up</span>
    </button>
  )
}

function WalletPill() {
  const wallet = useStore((s) => s.wallet)
  const setWallet = useStore((s) => s.setWallet)
  const toast = useStore((s) => s.toast)
  if (!wallet) return null
  return (
    <button
      onClick={async () => {
        await disconnectWallet()
        setWallet(null)
        toast('Wallet disconnected')
      }}
      className="glass group flex h-11 items-center gap-2 rounded-2xl px-3.5 text-[12px]"
      title="Disconnect"
    >
      {wallet.kind === 'solflare' ? <img src={SOLFLARE_ICON} alt="Solflare" className="h-[18px] w-[18px] rounded-[5px]" /> : <span className="h-2 w-2 rounded-full bg-mint shadow-[0_0_8px_#3dffa8]" />}
      <span className="num text-white group-hover:hidden">{short(wallet.address)}</span>
      <span className="hidden text-fog group-hover:inline">Disconnect</span>
      {wallet.kind === 'mock' && <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[9px] tracking-widest text-fog uppercase">demo</span>}
    </button>
  )
}

const THEMES = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
] as const

/** Small square: tap to cycle Dark → Light → System. The icon morphs with a little spin. */
/** Calendar button: opens the calendar (your events + what's on in the city); a green dot = something of yours today or later */
function CalendarButton() {
  const upcoming = useEvents((s) => s.mine.some((e) => !e.cancelled && e.endsAt > Date.now()))
  const unread = useInbox(inboxCount)
  return (
    <button
      onClick={() => useEvents.getState().setCalendarOpen(true)}
      className="glass-btn relative grid h-[34px] w-[34px] shrink-0 place-items-center !rounded-xl !p-0 sm:h-11 sm:w-11 sm:!rounded-2xl"
      aria-label={unread ? `Calendar · ${unread} new` : 'Calendar'}
      title="Calendar · your events"
    >
      <Icon name="calendar" className="h-[17px] w-[17px]" loop={unread > 0} />
      {unread > 0 ? (
        <span className="num absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#ff5a5a] px-1 text-[10px] font-bold text-white shadow-[0_0_10px_#ff5a5a]">{unread > 9 ? '9+' : unread}</span>
      ) : (
        upcoming && <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#14f195] shadow-[0_0_8px_#14f195]" />
      )}
    </button>
  )
}

function ThemeCube() {
  const pref = useStore((s) => s.themePref)
  const setPref = useStore((s) => s.setThemePref)
  const ref = useRef<HTMLButtonElement>(null)
  const i = THEMES.findIndex((t) => t.id === pref)
  const next = THEMES[(i + 1) % THEMES.length]!
  const cycle = () => {
    setPref(next.id)
    const icon = ref.current?.querySelector('svg')
    if (icon && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) gsap.fromTo(icon, { rotate: -120, scale: 0.6, opacity: 0 }, { rotate: 0, scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(2)' })
  }
  return (
    <button
      ref={ref}
      onClick={cycle}
      className="glass-btn grid h-[34px] w-[34px] shrink-0 place-items-center !rounded-xl !p-0 sm:h-11 sm:w-11 sm:!rounded-2xl"
      aria-label={`Appearance: ${THEMES[i]?.label ?? 'Dark'} — switch to ${next.label}`}
      title={`${THEMES[i]?.label ?? 'Dark'} · tap for ${next.label}`}
    >
      <Icon key={pref} name={pref === 'dark' ? 'moon' : pref === 'light' ? 'light' : 'monitor'} className="h-[17px] w-[17px]" />
    </button>
  )
}
