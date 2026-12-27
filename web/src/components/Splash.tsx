import { useLayoutEffect, useMemo, useRef } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import { reduced } from './bits'

const MIN_MS = 4600 // the intro always plays this long…
const MAX_MS = 10000 // …and never waits longer than this for the map

// OPINION logo gradient
const STOPS: [number, number, number][] = [
  [0x99, 0x45, 0xff],
  [0x4e, 0x8b, 0xc4],
  [0x14, 0xf1, 0x95],
]
const grad = (t: number) => {
  const k = Math.min(1, Math.max(0, t)) * (STOPS.length - 1)
  const i = Math.min(STOPS.length - 2, Math.floor(k))
  const f = k - i
  const a = STOPS[i]!
  const b = STOPS[i + 1]!
  return `rgb(${a.map((v, j) => Math.round(v + (b[j]! - v) * f)).join(',')})`
}

/** read once per page load (not per effect run: StrictMode runs effects twice) */
const SEEN = (() => {
  try {
    const v = sessionStorage.getItem('opinion:splash') === '1' && !location.search.includes('intro')
    sessionStorage.setItem('opinion:splash', '1')
    return v
  } catch {
    return false
  }
})()

type Hex = { x: number; y: number; d: number; c: string; lit: boolean }

/** A honeycomb with gaps: pointy-top hexes kept where a soft noise field is high, so it breaks into clusters. */
function buildHexes(w: number, h: number) {
  const r = Math.max(26, Math.min(44, Math.min(w, h) / 13)) // hex radius
  const dx = Math.sqrt(3) * r
  const dy = 1.5 * r
  const seed = Math.random() * 100
  const noise = (x: number, y: number) =>
    Math.sin(x * 0.011 + seed) * 0.5 + Math.sin(y * 0.014 - seed * 0.7) * 0.4 + Math.sin((x + y) * 0.007 + seed * 1.3) * 0.6 + Math.sin((x - y) * 0.019 + seed * 2.1) * 0.25
  const cx = w / 2
  const cy = h / 2
  const maxD = Math.hypot(cx, cy)
  const hexes: Hex[] = []
  for (let row = -1, y = -r; y < h + r * 2; row++, y += dy) {
    for (let x = (row & 1 ? dx / 2 : 0) - dx; x < w + dx; x += dx) {
      const d = Math.hypot(x - cx, y - cy) / maxD
      // keep the middle a little clearer for the word, and drop ~40% elsewhere into gaps
      if (noise(x, y) < -0.15 + (d < 0.22 ? 0.45 : 0)) continue
      hexes.push({ x, y, d, c: grad((x / w) * 0.75 + (y / h) * 0.25), lit: Math.random() < 0.16 })
    }
  }
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90)
    const rr = r * 0.88 // the gap between neighbours
    return `${(Math.cos(a) * rr).toFixed(1)},${(Math.sin(a) * rr).toFixed(1)}`
  }).join(' ')
  return { hexes, pts }
}

export default function Splash() {
  const done = useStore((s) => s.splashDone)
  const finish = useStore((s) => s.finishSplash)
  const ref = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const size = useMemo(() => ({ w: window.innerWidth, h: window.innerHeight }), [])
  const { hexes, pts } = useMemo(() => buildHexes(size.w, size.h), [size])

  useLayoutEffect(() => {
    if (SEEN) {
      finish()
      return
    }
    const root = ref.current!
    const q = gsap.utils.selector(root)
    const intro = gsap.timeline()
    const pulses: gsap.core.Tween[] = []
    const byDist = (_i: number, el: Element) => Number((el as SVGGElement).dataset.d) * 1.1

    if (!reduced()) {
      // 1 · the honeycomb draws itself outward from the centre
      intro
        .fromTo(q('.hx'), { opacity: 0, scale: 0.4, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: 0.9, ease: 'expo.out', stagger: byDist }, 0)
        // 2 · random cells breathe in the logo colours
        .add(() => {
          q('.hx-lit .hx-f').forEach((el, i) => {
            pulses.push(
              gsap.fromTo(el, { opacity: 0 }, { opacity: 0.85, duration: 0.7 + Math.random() * 0.6, ease: 'sine.inOut', yoyo: true, repeat: -1, repeatDelay: 0.2 + Math.random() * 0.8, delay: (i % 7) * 0.18 + Math.random() * 0.4 }),
            )
          })
        }, 0.6)
        // 3 · one colour wave rolls out from the centre through every cell
        .to(q('.hx-f'), { keyframes: [{ opacity: 0.7, duration: 0.35, ease: 'power2.out' }, { opacity: 0, duration: 0.9, ease: 'power2.in' }], stagger: byDist }, 2.0)
        .to(q('.hx-s'), { keyframes: [{ stroke: 'rgba(255,255,255,.55)', duration: 0.35 }, { stroke: 'rgba(255,255,255,.28)', duration: 0.9 }], stagger: byDist }, 2.0)
        // 4 · the field settles back and OPINION lands in the middle
        .to(q('.hx-field'), { opacity: 0.55, duration: 0.8, ease: 'power2.out' }, 3.0)
        .fromTo(q('.sp-l'), { opacity: 0, y: 30, filter: 'blur(14px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 1.1, ease: 'expo.out', stagger: 0.06 }, 3.0)
        .fromTo(q('.sp-glow'), { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 1.4, ease: 'expo.out' }, 3.1)
        .fromTo(q('.sp-meta'), { opacity: 0 }, { opacity: 1, duration: 0.6 }, 3.6)
    }

    // the bar fills over MIN_MS, then waits for the map
    const t0 = performance.now()
    gsap.to(bar.current, { scaleX: 0.86, duration: MIN_MS / 1000, ease: 'power2.out' })
    let exiting = false
    const exit = () => {
      if (exiting) return
      exiting = true
      clearInterval(poll)
      gsap
        .timeline({ onComplete: finish })
        .to(bar.current, { scaleX: 1, duration: 0.3, ease: 'power2.out' })
        .to(q('.sp-text'), { scale: 1.08, opacity: 0, filter: 'blur(12px)', duration: 0.8, ease: 'power3.in' }, 0.15)
        .to(q('.hx-field'), { scale: 1.5, opacity: 0, transformOrigin: '50% 50%', duration: 1.1, ease: 'power3.in' }, 0.1)
        .to(root, { opacity: 0, duration: 0.6, ease: 'power2.inOut' }, 0.7)
    }
    const poll = setInterval(() => {
      const el = performance.now() - t0
      if ((el > MIN_MS && useStore.getState().mapReady) || el > MAX_MS) exit()
    }, 150)
    root.addEventListener('click', exit)
    return () => {
      clearInterval(poll)
      intro.kill()
      pulses.forEach((p) => p.kill())
    }
  }, [finish])

  if (done) return null
  return (
    <div ref={ref} className="force-dark fixed inset-0 z-50 overflow-hidden bg-black" role="presentation">
      <svg aria-hidden className="hx-field pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid slice">
        {hexes.map((hx, i) => (
          <g key={i} className={`hx ${hx.lit ? 'hx-lit' : ''}`} data-d={hx.d.toFixed(3)} transform={`translate(${hx.x.toFixed(1)} ${hx.y.toFixed(1)})`}>
            <polygon className="hx-f" points={pts} fill={hx.c} opacity={0} />
            <polygon className="hx-s" points={pts} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth={2} strokeLinejoin="round" />
          </g>
        ))}
      </svg>
      <div className="sp-text pointer-events-none relative flex h-full flex-col items-center justify-center px-6 text-center">
        <div aria-hidden className="sp-glow absolute h-[38vmin] w-[80vmin] rounded-full bg-black blur-3xl" />
        <h1 className="relative flex justify-center text-[17vw] leading-none font-bold tracking-[-0.045em] text-white md:text-[140px]" style={{ fontFamily: "'DM Sans', Inter, system-ui, sans-serif" }}>
          {['O', 'P', 'I', 'N', 'I', 'ON'].map((l, i) => (
            <span key={i} className={`sp-l inline-block ${i === 5 ? 'bg-gradient-to-r from-[#9945FF] via-[#4E8BC4] to-[#14F195] bg-clip-text text-transparent' : ''}`}>
              {l}
            </span>
          ))}
        </h1>
        <div className="sp-meta relative mt-8 w-[160px]">
          <div className="h-px w-full overflow-hidden bg-white/10">
            <div ref={bar} className="h-full origin-left scale-x-0 bg-white/70" />
          </div>
        </div>
      </div>
    </div>
  )
}
