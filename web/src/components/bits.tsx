import { useEffect, useRef, useState, type ReactNode } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'
import { avatarSrc } from '../lib/avatars'
import { Icon } from './Icon'

gsap.registerPlugin(useGSAP)

export const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function Avatar({ id, handle, size = 28, ring }: { id: string; handle?: string; size?: number; ring?: string }) {
  return (
    <img
      src={avatarSrc(id, handle)}
      width={size}
      height={size}
      alt={handle ?? ''}
      className="shrink-0 rounded-full"
      style={{ width: size, height: size, boxShadow: ring ? `0 0 0 1.5px #000, 0 0 0 3px ${ring}` : undefined }}
    />
  )
}

/** Tween a number toward its new value — big-number energy. */
export function Ticker({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const state = useRef({ v: value })
  useEffect(() => {
    const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    if (reduced()) {
      state.current.v = value
      if (ref.current) ref.current.textContent = fmt(value)
      return
    }
    const t = gsap.to(state.current, {
      v: value,
      duration: 1.1,
      ease: 'expo.out',
      onUpdate: () => {
        if (ref.current) ref.current.textContent = fmt(state.current.v)
      },
    })
    return () => {
      t.kill()
    }
  }, [value, decimals])
  return <span ref={ref} className={`num ${className ?? ''}`} />
}

/** Glass panel that rises out of the dark. Left rail on desktop, bottom sheet on mobile. */
/** `top` stays pinned under the header and `footer` pinned at the bottom (both outside the scroll area). `title` can be a node (e.g. a person pill). */
export function Panel({ title, kicker, children, onClose, right, top, footer }: { title: ReactNode; kicker?: string; children: ReactNode; onClose?: () => void; right?: ReactNode; top?: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useGSAP(
    () => {
      if (reduced()) return
      gsap.from(ref.current, { y: 24, opacity: 0, filter: 'blur(8px)', duration: 0.6, ease: 'expo.out' })
      gsap.from('[data-stagger] > *', { y: 14, opacity: 0, duration: 0.5, ease: 'expo.out', stagger: 0.04, delay: 0.08 })
    },
    { scope: ref },
  )
  return (
    <section
      ref={ref}
      className="glass-strong pointer-events-auto absolute inset-x-2 bottom-[calc(var(--dock-h)+10px)] z-20 flex max-h-[62vh] flex-col overflow-hidden rounded-[22px] md:inset-x-auto md:bottom-[calc(var(--dock-h)+14px)] md:left-4 md:top-[84px] md:max-h-none md:w-[400px]"
    >
      <header className="relative flex items-start justify-between gap-3 px-5 pt-5 pb-3.5">
        <div className="min-w-0">
          {kicker && <div className="mb-1.5 truncate text-[10px] font-semibold tracking-[0.24em] text-fog uppercase">{kicker}</div>}
          <h2 className="font-display line-clamp-2 text-[22px] leading-[1.1] font-semibold tracking-[-0.01em] break-words text-white">{title}</h2>
        </div>
        <div className="flex items-center gap-2">
          {right}
          {onClose && (
            <button onClick={onClose} aria-label="Close" className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0 text-fog hover:text-white">
              <Icon name="close" className="h-4 w-4" />
            </button>
          )}
        </div>
        <span aria-hidden className="hair absolute inset-x-5 bottom-0" />
      </header>
      {top && <div className="relative z-[1] shrink-0 px-5 pt-3">{top}</div>}
      <div className={`scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pt-3 text-[13.5px] leading-relaxed ${footer ? 'pb-3' : 'pb-5'}`} data-stagger>
        {children}
      </div>
      {footer && <div className="relative shrink-0 border-t hairline bg-[var(--sheet-foot)] px-4 pt-3 pb-4">{footer}</div>}
    </section>
  )
}

/** Regular hexagon (pointy top) of radius r around (cx, cy) as a 6-point clip-path, in px. */
const hexClip = (cx: number, cy: number, r: number) =>
  `polygon(${[90, 30, -30, -90, -150, 150].map((a) => `${(cx + r * Math.cos((a * Math.PI) / 180)).toFixed(1)}px ${(cy - r * Math.sin((a * Math.PI) / 180)).toFixed(1)}px`).join(', ')})`
/** The same 6 points stretched to the panel's corners (top-mid, top-right, bottom-right, bottom-mid, bottom-left, top-left). */
const rectClip = (w: number, h: number) => `polygon(${w / 2}px 0px, ${w}px 0px, ${w}px ${h}px, ${w / 2}px ${h}px, 0px ${h}px, 0px 0px)`

/**
 * Hex window: a see-through glass panel that grows out of a hexagon. Phones get a compact sheet (the map stays visible
 * above it) with a handle to expand; desktop keeps the left column. `popKey` replays the pop when another hex is picked.
 */
export function HexPanel({ title, kicker, children, onClose, right, popKey }: { title: string; kicker?: string; children: ReactNode; onClose?: () => void; right?: ReactNode; popKey?: string }) {
  const ref = useRef<HTMLElement>(null)
  const glass = useRef<HTMLDivElement>(null)
  const ring = useRef<SVGSVGElement>(null)
  const [tall, setTall] = useState(false)
  useGSAP(
    () => {
      const el = glass.current
      if (!el || reduced()) return
      const { width: w, height: h } = el.getBoundingClientRect()
      const r = Math.min(w, h) * 0.16
      const tl = gsap.timeline({ onComplete: () => void gsap.set(el, { clearProps: 'clipPath' }) })
      tl.fromTo(ring.current, { scale: 0.2, rotate: -30, opacity: 0 }, { scale: 1, rotate: 0, opacity: 1, duration: 0.42, ease: 'back.out(1.8)' })
        .fromTo(el, { clipPath: hexClip(w / 2, h / 2, r), opacity: 0.4 }, { clipPath: hexClip(w / 2, h / 2, r * 1.25), opacity: 1, duration: 0.3, ease: 'power2.out' }, 0)
        .to(el, { clipPath: rectClip(w, h), duration: 0.55, ease: 'expo.inOut' }, 0.3)
        .to(ring.current, { scale: 2.6, opacity: 0, duration: 0.6, ease: 'power2.out' }, 0.32)
        .from(el.querySelectorAll('[data-stagger] > *'), { y: 10, opacity: 0, duration: 0.4, ease: 'expo.out', stagger: 0.035 }, 0.55)
    },
    { scope: ref, dependencies: [popKey], revertOnUpdate: true },
  )
  return (
    <section
      ref={ref}
      className={`pointer-events-none absolute inset-x-2 bottom-[calc(var(--dock-h)+10px)] z-20 flex flex-col md:inset-x-auto md:bottom-[calc(var(--dock-h)+14px)] md:left-4 md:top-[84px] md:w-[400px] ${tall ? 'max-h-[74vh]' : 'max-h-[42vh]'} md:max-h-none`}
    >
      <div ref={glass} className="hex-glass pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px]">
        <button onClick={() => setTall((v) => !v)} className="mx-auto mt-1.5 block h-4 w-14 shrink-0 md:hidden" aria-label={tall ? 'Make the hex window smaller' : 'Make the hex window taller'} aria-expanded={tall}>
          <span className="mx-auto block h-1 w-9 rounded-full bg-white/30" />
        </button>
        <header className="flex items-start justify-between gap-3 px-4 pt-1 pb-2 md:px-5 md:pt-5 md:pb-3">
          <div className="min-w-0">
            {kicker && <div className="mb-1 truncate text-[9.5px] font-medium tracking-[0.22em] text-fog uppercase md:text-[10px] md:tracking-[0.25em]">{kicker}</div>}
            <h2 className="font-display truncate text-[18px] leading-none font-semibold tracking-tight text-white md:text-[22px]">{title}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {right}
            {onClose && (
              <button onClick={onClose} aria-label="Close" className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0 text-fog hover:text-white">
                <Icon name="close" className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>
        <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4 md:px-5 md:pb-5" data-stagger>
          {children}
        </div>
      </div>
      {/* the transparent hexagon the window pops out of (outside the clip, so it can ring past the edges) */}
      <svg ref={ring} viewBox="-50 -50 100 100" className="hex-ring pointer-events-none absolute top-1/2 left-1/2 -mt-[60px] -ml-[60px] h-[120px] w-[120px] opacity-0" aria-hidden>
        <polygon points="0,-46 39.8,-23 39.8,23 0,46 -39.8,23 -39.8,-23" fill="rgba(255,255,255,.07)" stroke="rgba(255,255,255,.8)" strokeWidth="1.6" />
      </svg>
    </section>
  )
}

export { Icon }

/** "LUMA" / "EVENTBRITE" pill for events pulled from live feeds. */
export function SourceBadge({ source }: { source?: string }) {
  if (source !== 'luma' && source !== 'eventbrite') return null
  return (
    <span className={`ml-1.5 inline-block rounded px-1.5 py-px align-middle font-mono text-[9px] font-bold tracking-[0.12em] ${source === 'luma' ? 'bg-white text-black' : 'bg-[#f05537] text-white'}`}>
      {source === 'luma' ? 'LUMA' : 'EVENTBRITE'}
    </span>
  )
}

// ── chat helpers: day separators, clock time and "same sender" grouping
const dayKey = (ts: number) => new Date(ts).toDateString()
export function dayLabel(ts: number) {
  const d = new Date(ts)
  const today = new Date()
  const y = new Date(today.getTime() - 864e5)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
}
export const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
/** For message i in a time-sorted list: does a new day start here, and does it continue the previous sender's run (< 3 min)? */
export function chatMeta<T>(list: T[], i: number, at: (m: T) => number, from: (m: T) => string) {
  const m = list[i]!
  const p = i > 0 ? list[i - 1] : undefined
  const newDay = !p || dayKey(at(p)) !== dayKey(at(m))
  const cont = !!p && !newDay && from(p) === from(m) && at(m) - at(p) < 3 * 60_000
  return { newDay, cont }
}
export function DaySep({ ts }: { ts: number }) {
  return (
    <li className="day-sep" role="separator">
      {dayLabel(ts)}
    </li>
  )
}
