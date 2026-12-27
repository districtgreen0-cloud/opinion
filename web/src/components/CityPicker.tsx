import { useEffect, useMemo, useRef, useState } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'
import { useStore } from '../store'
import { cityData, cityFor } from '../data/mock'
import { mapHandle } from '../map/handle'
import { toCell } from '../lib/h3'
import { km } from '../lib/format'
import { fmtCoords, fold, mapPlaces, parseCoords, photon, reverse, type Hit } from '../lib/search'
import { Icon } from './Icon'
import type { CityRow } from '../map/worldLayer'
import type { City } from '../lib/types'

const META: Record<string, { country: string }> = {
  ldn: { country: 'United Kingdom' },
  nyc: { country: 'United States' },
  sf: { country: 'California' },
  bgd: { country: 'Srbija' },
  ns: { country: 'Srbija' },
  rom: { country: 'Italia' },
}

const ROW_ICON: Record<Hit['kind'], string> = { coords: 'crosshair', place: 'pin', event: 'calendar', city: 'globe' }
const MAX_ROWS = 7

/** Fly to a place / pin / event: same city → straight there; elsewhere → enter that city first, then land on the spot. */
function goTo(h: Hit) {
  const s = useStore.getState()
  if (h.kind === 'event') {
    s.selectCell(toCell(h.lat, h.lng))
    s.selectEvent(h.id)
    return s.flyTo(h.lng, h.lat, 16.4)
  }
  if (h.kind === 'city') return
  const here = s.entered && km(s.city.center[1], s.city.center[0], h.lat, h.lng) < 40
  if (!here) s.openCity(cityFor(h.city ?? (h.kind === 'coords' ? 'Dropped pin' : h.name), h.country ?? '', h.lng, h.lat))
  s.selectCell(toCell(h.lat, h.lng))
  // a pin is named after its street / spot ("Knez Mihailova"), the coordinates go underneath
  if (h.kind === 'coords') s.selectPlace({ name: h.name === fmtCoords(h.lat, h.lng) ? 'Dropped pin' : h.name.split(', ')[0], kind: fmtCoords(h.lat, h.lng) })
  else s.selectPlace({ name: h.name, kind: h.sub })
  s.flyTo(h.lng, h.lat, 17)
}

/**
 * One search box: cities, businesses on the map, events and coordinates.
 * Coordinates are instant; map businesses come from the tiles already loaded (instant, offline); Photon fills in the rest.
 */
/** < 1024 px, kept in sync on resize / rotation (a one-off innerWidth read went stale on tablets). */
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1024)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023.98px)')
    const on = () => setNarrow(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

function CitySearch({ onPick }: { onPick: (c: City) => void }) {
  const narrow = useNarrow()
  const hexOpen = useStore((s) => !!s.selectedCell || s.tab !== 'explore')
  const sheetOnPhone = hexOpen && narrow
  const navigating = useStore((s) => !!s.nav) // the trip panel owns the bottom of the screen
  const entered = useStore((s) => s.entered)
  const city = useStore((s) => s.city)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<CityRow[]>([])
  const [far, setFar] = useState<Hit[]>([])
  const [pin, setPin] = useState<{ label: string; city?: string; country?: string } | null>(null)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/world/cities.json').then((r) => r.json()).then(setRows).catch(() => {})
  }, [])
  const needle = fold(q)
  const coords = useMemo(() => parseCoords(q), [q])

  // remote: Photon search (biased to the city you're in), or a reverse lookup to name a coordinate
  useEffect(() => {
    setFar([])
    setPin(null)
    setActive(0)
    const ctl = new AbortController()
    let t: ReturnType<typeof setTimeout> | undefined
    if (coords) t = setTimeout(() => reverse(coords.lat, coords.lng, ctl.signal).then(setPin).catch(() => {}), 300)
    else if (needle.length >= 3) {
      const m = mapHandle.current
      const c = entered && m && m.getZoom() >= 10 ? m.getCenter() : null
      t = setTimeout(() => photon(needle, c && { lat: c.lat, lng: c.lng }, ctl.signal).then(setFar).catch(() => {}), 250)
    }
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [needle, coords, entered])

  const list = useMemo<Hit[]>(() => {
    if (coords) {
      return [{ kind: 'coords', name: pin?.label || fmtCoords(coords.lat, coords.lng), sub: pin ? fmtCoords(coords.lat, coords.lng) : 'Coordinates', ...coords, city: pin?.city, country: pin?.country }]
    }
    if (!needle) return []
    const local = entered ? mapPlaces(needle, 4) : []
    const events: Hit[] = entered
      ? cityData(city)
          .events.filter((e) => fold(e.title).includes(needle) || fold(e.venue).includes(needle))
          .slice(0, 2)
          .map((e) => ({ kind: 'event', name: e.title, sub: e.venue || 'Event', lng: e.lng, lat: e.lat, id: e.id }))
      : []
    const cities: Hit[] = rows
      .filter((r) => fold(r[0]).startsWith(needle))
      .slice(0, entered ? 2 : 5)
      .map((r) => ({ kind: 'city', name: r[0], sub: r[1], lng: r[2], lat: r[3] }))
    const seen = new Set<string>()
    const out: Hit[] = []
    for (const h of [...local, ...events, ...cities, ...far]) {
      // one row per name+spot (Photon often repeats a business the map already found)
      // (a street named after a landmark is a different result from the landmark)
      const k = h.kind === 'city' ? `c|${fold(h.name)}|${fold(h.sub)}` : `${fold(h.name)}|${h.sub.startsWith('Street')}|${h.lat.toFixed(3)}|${h.lng.toFixed(3)}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(h)
      if (out.length >= MAX_ROWS) break
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle, coords, pin, far, rows, entered, city])

  const pick = (h: Hit) => {
    if (h.kind === 'city') onPick(cityFor(h.name, h.sub, h.lng, h.lat))
    else goTo(h)
    setQ('')
    input.current?.blur()
  }
  if (sheetOnPhone || navigating) return null // a panel covers this spot
  return (
    <div className={`pointer-events-auto relative w-full ${hexOpen ? 'max-w-[340px] md:max-w-[300px]' : 'max-w-[340px]'}`}>
      {list.length > 0 && (
        <ul className="glass-strong absolute inset-x-0 bottom-full mb-2 overflow-hidden rounded-2xl p-1" style={{ background: 'var(--panel-solid)' }} aria-label="Search results" role="listbox">
          {list.map((h, i) => (
            <li key={`${h.kind}${h.name}${h.lng}${h.lat}`} role="option" aria-selected={i === active}>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(h)}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-left hover:bg-white/10 ${i === active ? 'bg-white/[.07]' : ''}`}
              >
                <Icon name={ROW_ICON[h.kind]} className="h-3.5 w-3.5 shrink-0 text-white/45" draw={false} />
                <span className="min-w-0 flex-1 truncate text-[13px] text-white">{h.name}</span>
                <span className="max-w-[45%] shrink-0 truncate text-[11px] text-fog">{h.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        className="input map-search !rounded-full !py-2 text-center text-[13px]"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return setQ(''), input.current?.blur()
          if (!list.length) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length)
          } else if (e.key === 'Enter') pick(list[Math.min(active, list.length - 1)])
        }}
        placeholder={entered ? 'Search places, cities or coordinates' : 'Search a city, place or coordinates'}
        aria-label="Search cities, places or coordinates"
        autoComplete="off"
        enterKeyHint="search"
      />
    </div>
  )
}

/** World view → just the search box: picking a city plays the fly-in. Capitals and the launch cities are tapped on the map. */
export default function CityPicker() {
  const splashDone = useStore((s) => s.splashDone)
  const mapReady = useStore((s) => s.mapReady)
  // phones: the events / sports card rows sit above the dock, so the search goes above them
  const stripUp = useStore((s) => s.entered && s.tab === 'explore' && (s.homeFilter === 'event' || s.homeFilter === 'sport') && !s.selectedCell)
  const tallStrip = useStore((s) => s.homeFilter === 'sport')
  // desktop: an open hex window or tab panel takes the left column → centre the search in what's left, not over it
  const hexOpen = useStore((s) => (s.tab === 'explore' && !!s.selectedCell) || s.tab !== 'explore')
  const [flying, setFlying] = useState<City | null>(null)
  const fly = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      if (!flying || !fly.current) return
      gsap
        .timeline({ onComplete: () => setFlying(null) })
        .fromTo('.fly-k', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.5, ease: 'expo.out' })
        .fromTo('.fly-n', { opacity: 0, scale: 1.25, letterSpacing: '0.4em', filter: 'blur(16px)' }, { opacity: 1, scale: 1, letterSpacing: '-0.02em', filter: 'blur(0px)', duration: 1.6, ease: 'expo.out' }, 0.1)
        .fromTo('.fly-d', { opacity: 0 }, { opacity: 1, duration: 0.6 }, 0.7)
        .to(fly.current, { opacity: 0, scale: 0.92, filter: 'blur(10px)', duration: 1.1, ease: 'power2.in' }, 3.0)
    },
    { scope: fly, dependencies: [flying] },
  )

  return (
    <>
      {splashDone && mapReady && (
        <div className={`pointer-events-none fixed inset-x-0 z-40 flex justify-center px-3 ${stripUp ? (tallStrip ? 'bottom-[calc(var(--dock-h)+138px)]' : 'bottom-[calc(var(--dock-h)+98px)]') : 'bottom-[calc(var(--dock-h)+14px)]'} lg:bottom-[calc(var(--dock-h)+14px)] ${hexOpen ? 'md:max-[1167px]:pl-[432px]' : ''}`}>
          <CitySearch
            onPick={(c) => {
              setFlying(c)
              useStore.getState().openCity(c)
            }}
          />
        </div>
      )}
      {flying && (
        <div ref={fly} className="pointer-events-none fixed inset-0 z-40 grid place-items-center text-center">
          <div>
            <div className="fly-k font-mono text-[11px] tracking-[0.3em] text-white/60 uppercase">Flying in · {META[flying.id]?.country ?? flying.district}</div>
            <div className="fly-n font-display mt-2 text-[14vw] leading-none font-bold text-white [text-shadow:0_0_60px_rgba(153,69,255,.55)] md:text-[120px]">{flying.name}</div>
            <div className="fly-d mt-3 text-[13px] text-white/60">{flying.district}</div>
          </div>
        </div>
      )}
    </>
  )
}
