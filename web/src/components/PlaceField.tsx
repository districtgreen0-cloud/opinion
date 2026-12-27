import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { mapHandle } from '../map/handle'
import { reversePlace, searchPlaces, type Place } from '../lib/route'
import { fmtCoords, fold, latin, mapPlaces, parseCoords } from '../lib/search'
import { linkProvider } from '../lib/coverArt'
import { Icon } from './bits'

export type Spot = { name: string; address: string; lat: number; lng: number }
export const looksLikeUrl = (s: string) => /^(https?:\/\/|www\.)\S+\.\S+/i.test(s.trim()) || /^[a-z0-9-]+\.(zoom\.us|google\.com|microsoft\.com)\//i.test(s.trim())

const RECENT = 'opinion:recentPlaces'
const recent = (): Spot[] => {
  try {
    return (JSON.parse(localStorage.getItem(RECENT) ?? '[]') as Spot[]).slice(0, 5)
  } catch {
    return []
  }
}
/** Remember a venue for next time (newest first, no duplicates). */
export function rememberPlace(s: Spot) {
  try {
    const l = [s, ...recent().filter((r) => !(fold(r.name) === fold(s.name) && Math.abs(r.lat - s.lat) < 1e-4))].slice(0, 5)
    localStorage.setItem(RECENT, JSON.stringify(l))
  } catch {
    /* storage blocked */
  }
}

type Row = { key: string; icon: string; title: string; sub: string; spot?: Spot; named?: boolean; act?: () => void }

/**
 * Event location: one input with a dropdown — recent places, "Where I am" / "Map centre", businesses already on the map
 * (instant), OpenStreetMap search (biased to the map), and coordinates. Pins get a real name by reverse lookup.
 * Pasting a meeting link hands it to the virtual-link field instead.
 */
export function PlaceField({ value, onChange, onLink }: { value: Spot | null; onChange: (s: Spot | null) => void; onLink: (url: string) => void }) {
  const city = useStore((s) => s.city)
  const pos = useStore((s) => s.pos)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [far, setFar] = useState<Place[]>([])
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const needle = fold(q)
  const coords = useMemo(() => parseCoords(q), [q])
  const isLink = looksLikeUrl(q)

  useEffect(() => {
    setFar([])
    setActive(0)
    if (!open || needle.length < 3 || coords || isLink) return
    const ac = new AbortController()
    const t = setTimeout(() => {
      searchPlaces(q.trim(), biasPoint(), ac.signal).then(setFar).catch(() => {})
    }, 260)
    return () => {
      clearTimeout(t)
      ac.abort()
    }
  }, [needle, open, coords, isLink]) // eslint-disable-line react-hooks/exhaustive-deps

  // search near what you're looking at: the map when zoomed into a city, else where you are / your city
  const biasPoint = (): [number, number] => {
    const m = mapHandle.current
    if (m && m.getZoom() >= 10) {
      const c = m.getCenter()
      return [c.lng, c.lat]
    }
    return pos ? [pos.lng, pos.lat] : city.center
  }

  /** Set the spot now; if it has no proper name/address yet, fill it in from a reverse lookup. */
  const choose = (s: Spot, named = true) => {
    onChange(s)
    setOpen(false)
    setQ('')
    if (named && s.address) return
    reversePlace([s.lng, s.lat]).then((p) => {
      if (!p) return
      onChange({ ...s, name: named ? s.name : latin(p.name) || s.name, address: s.address || latin(p.detail) })
    })
  }

  const rows = useMemo<Row[]>(() => {
    if (isLink) return [{ key: 'link', icon: 'link', title: `Use as ${linkProvider(q)} link`, sub: 'Goes in the virtual link field', act: () => { onLink(q.trim()); setOpen(false); setQ('') } }]
    if (coords) return [{ key: 'xy', icon: 'crosshair', title: fmtCoords(coords.lat, coords.lng), sub: 'Coordinates · we’ll name the spot', spot: { name: 'Pinned location', address: '', ...coords }, named: false }]
    if (!needle) {
      const out: Row[] = []
      if (pos) out.push({ key: 'me', icon: 'target', title: 'Where I am', sub: 'Your current location', spot: { name: 'My location', address: '', lat: pos.lat, lng: pos.lng }, named: false })
      const [lng, lat] = biasPoint()
      const zoomedIn = (mapHandle.current?.getZoom() ?? 0) >= 10
      out.push({ key: 'centre', icon: 'crosshair', title: zoomedIn ? 'Map centre' : `${city.name} centre`, sub: zoomedIn ? 'The spot in the middle of the map' : 'Zoom into the map to pin an exact spot', spot: { name: 'Pinned location', address: '', lat, lng }, named: false })
      for (const r of recent()) out.push({ key: `r${r.lat}${r.lng}`, icon: 'clock', title: r.name, sub: r.address || fmtCoords(r.lat, r.lng), spot: r })
      return out
    }
    const local: Row[] = mapPlaces(needle, 4).map((h) => ({ key: `m${h.lat}${h.lng}`, icon: 'pin', title: h.name, sub: h.sub, spot: { name: h.name, address: '', lat: h.lat, lng: h.lng } }))
    const seen = new Set(local.map((r) => fold(r.title)))
    const remote: Row[] = far
      .filter((p) => {
        // Photon repeats one street once per OSM segment
        const k = `${fold(p.name)}|${fold(p.detail)}`
        if (seen.has(fold(p.name)) || seen.has(k)) return false
        seen.add(k)
        return true
      })
      .map((p) => ({ key: `p${p.at[0]}${p.at[1]}`, icon: 'pin', title: latin(p.name), sub: latin(p.detail), spot: { name: latin(p.name), address: latin(p.detail), lat: p.at[1], lng: p.at[0] } }))
    return [...local, ...remote].slice(0, 7)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle, coords, isLink, far, pos, open])

  const run = (r: Row) => (r.act ? r.act() : r.spot && choose(r.spot, r.named !== false))
  const section = !needle && rows.findIndex((r) => r.key.startsWith('r'))

  if (!open)
    return (
      <div className="flex items-center">
        <button className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left" onClick={() => { setOpen(true); setTimeout(() => input.current?.focus(), 0) }}>
          <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="pin" className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] text-white">{value ? value.name : 'Add Event Location'}</span>
            <span className="block truncate text-[12.5px] text-fog">{value ? value.address || fmtCoords(value.lat, value.lng) : 'Venue, address or coordinates'}</span>
          </span>
          {value && <span className="text-[12px] text-fog">Change</span>}
        </button>
        {value && (
          <button onClick={() => onChange(null)} className="mr-3 grid h-8 w-8 place-items-center rounded-full text-fog hover:bg-white/10 hover:text-white" aria-label="Remove location"><Icon name="close" className="h-4 w-4" /></button>
        )}
      </div>
    )

  return (
    <div className="p-2">
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-fog"><Icon name="search" className="h-4 w-4" draw={false} /></span>
        <input
          ref={input}
          className="input !pl-9"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') return setOpen(false)
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % Math.max(1, rows.length))
            } else if (e.key === 'Enter' && rows[active]) {
              e.preventDefault()
              run(rows[active])
            }
          }}
          placeholder="Venue, address or coordinates"
          aria-label="Event location"
          autoComplete="off"
          enterKeyHint="search"
        />
      </div>
      <ul className="mt-1.5 max-h-72 overflow-y-auto" role="listbox" aria-label="Locations">
        {rows.map((r, i) => (
          <li key={r.key} role="option" aria-selected={i === active}>
            {i === section && <div className="px-2.5 pt-2 pb-1 text-[11px] text-fog">Recent locations</div>}
            <button
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => run(r)}
              className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${i === active ? 'bg-white/[.07]' : ''}`}
            >
              <Icon name={r.icon} className="h-4 w-4 shrink-0 text-white/55" draw={false} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-white">{r.title}</span>
                <span className="block truncate text-[11.5px] text-fog">{r.sub}</span>
              </span>
            </button>
          </li>
        ))}
        {needle.length >= 3 && !rows.length && <li className="px-2.5 py-2 text-[12.5px] text-fog">Searching…</li>}
      </ul>
      <div className="mt-1 flex justify-end">
        <button className="chip" onClick={() => setOpen(false)}>Done</button>
      </div>
    </div>
  )
}

const ZOOM_NEW = 'https://zoom.us/meeting/schedule'
const MEET_NEW = 'https://meet.google.com/new'

/** Virtual link, separate from the venue (an event can have both). Zoom / Google Meet open in a new tab to create one. */
export function LinkField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [waiting, setWaiting] = useState<string | null>(null)
  const ok = looksLikeUrl(draft) || /^[a-z0-9.-]+\.[a-z]{2,}\/\S+/i.test(draft.trim())
  const save = () => {
    if (!ok) return
    onChange(draft.trim())
    setOpen(false)
    setDraft('')
    setWaiting(null)
  }
  // coming back from the Zoom / Meet tab with a link on the clipboard → offer it
  useEffect(() => {
    if (!waiting) return
    const back = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const t = (await navigator.clipboard.readText()).trim()
        if (looksLikeUrl(t) || /zoom\.us\/|meet\.google\.com\//.test(t)) setDraft(t)
      } catch {
        /* clipboard needs permission: the user pastes */
      }
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [waiting])

  if (!open)
    return (
      <div className="flex items-center">
        <button className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left" onClick={() => { setDraft(value); setOpen(true) }}>
          <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="monitor" className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] text-white">{value ? `${linkProvider(value)} link` : 'Add Virtual Link'}</span>
            <span className="block truncate text-[12.5px] text-fog">{value || 'Zoom, Google Meet or any link'}</span>
          </span>
          {value && <span className="text-[12px] text-fog">Change</span>}
        </button>
        {value && (
          <button onClick={() => onChange('')} className="mr-3 grid h-8 w-8 place-items-center rounded-full text-fog hover:bg-white/10 hover:text-white" aria-label="Remove virtual link"><Icon name="close" className="h-4 w-4" /></button>
        )}
      </div>
    )

  return (
    <div className="p-2">
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-fog"><Icon name="link" className="h-4 w-4" draw={false} /></span>
        <input
          autoFocus
          className="input !pl-9"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => (e.key === 'Enter' ? (e.preventDefault(), save()) : e.key === 'Escape' && setOpen(false))}
          placeholder="Paste a meeting link"
          aria-label="Virtual link"
          inputMode="url"
          autoComplete="off"
        />
      </div>
      <div className="px-2.5 pt-2.5 pb-1 text-[11px] text-fog">Create a meeting</div>
      {(
        [
          ['Zoom', ZOOM_NEW, 'Create Zoom meeting'],
          ['Google Meet', MEET_NEW, 'Create Google Meet'],
        ] as const
      ).map(([k, href, label]) => (
        <a key={k} href={href} target="_blank" rel="noreferrer" onClick={() => setWaiting(k)} className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] text-white hover:bg-white/[.07]">
          <Icon name="camera" className="h-4 w-4 text-white/55" draw={false} />
          <span className="flex-1">{label}</span>
          <Icon name="external" className="h-3.5 w-3.5 text-fog" draw={false} />
        </a>
      ))}
      <p className="flex items-start gap-2 px-2.5 pt-1.5 text-[11.5px] leading-snug text-fog">
        <Icon name="info" className="mt-0.5 h-3.5 w-3.5 shrink-0" draw={false} />
        {waiting ? `Copy the ${waiting} link in the new tab and paste it above.` : 'Already have a link? Paste it above. Guests see it after they register.'}
      </p>
      <div className="mt-2 flex justify-end gap-1.5">
        <button className="chip" onClick={() => setOpen(false)}>Cancel</button>
        <button className="chip !border-white/40 !text-white disabled:opacity-40" disabled={!ok} onClick={save}>Save link</button>
      </div>
    </div>
  )
}
