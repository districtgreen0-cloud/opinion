import { useEffect, useMemo, useRef, useState } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import { LIVE } from '../lib/api'
import { addExternalEvents } from '../data/mock'
import { apiUrl, coverCss, createEvent, toVEvent, updateEvent, uploadCover, useEvents, type UEvent } from '../lib/userEvents'
import { encode, paintTicket, render } from '../lib/coverArt'
import CoverDesigner, { bodySpecOf, loadFont, newDesign, paletteOfCover, specOf, type Design } from './CoverDesigner'
import { LinkField, PlaceField, rememberPlace, type Spot } from './PlaceField'
import { Avatar, reduced, Icon } from './bits'

const pad = (n: number) => String(n).padStart(2, '0')
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeStr = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const join = (date: string, time: string) => new Date(`${date}T${time || '00:00'}`).getTime()
const niceDate = (date: string) => new Date(`${date}T12:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const gmt = () => {
  const o = -new Date().getTimezoneOffset()
  return `GMT${o >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`
}
/** Luma-style event creation: cover + theme on the left, name / time / place / description / options on the right. */
export default function CreateEvent() {
  const open = useEvents((s) => s.createOpen)
  return open ? <Sheet /> : null
}

function Sheet() {
  const ev = useEvents.getState()
  const account = useStore((s) => s.account)
  const me = useStore((s) => s.me)
  const toast = useStore((s) => s.toast)
  const root = useRef<HTMLDivElement>(null)

  const start0 = useMemo(() => {
    const d = new Date()
    d.setMinutes(0, 0, 0)
    d.setHours(d.getHours() + 1)
    return d
  }, [])
  // editing an existing event: every field starts from it
  const [editing] = useState<UEvent | null>(() => useEvents.getState().editing)
  const e0 = editing
  const s0 = e0 ? new Date(e0.startsAt) : start0
  const n0 = e0 ? new Date(e0.endsAt) : new Date(start0.getTime() + 2 * 3600_000)
  const [title, setTitle] = useState(e0?.title ?? '')
  const [sd, setSd] = useState(dateStr(s0))
  const [st, setSt] = useState(timeStr(s0))
  const [ed, setEd] = useState(dateStr(n0))
  const [et, setEt] = useState(timeStr(n0))
  const [loc, setLoc] = useState<Spot | null>(() => {
    if (e0) return e0.lat !== null && e0.lng !== null ? { name: e0.venue, address: e0.address, lat: e0.lat, lng: e0.lng } : null
    const p = useEvents.getState().createPreset
    return p ? { name: p.name, address: '', lat: p.lat, lng: p.lng } : null
  })
  const [link, setLink] = useState(e0?.virtualUrl ?? '')
  const [desc, setDesc] = useState(e0?.description ?? '')
  const [descOpen, setDescOpen] = useState(!!e0?.description)
  const [visibility, setVisibility] = useState<'public' | 'private'>(e0?.visibility ?? 'public')
  const [design, setDesign] = useState<Design>(newDesign)
  const [redesign, setRedesign] = useState(!e0) // edit: keep the current ticket design unless asked
  const [notify, setNotify] = useState(true)
  const cover = design.image
  const [price, setPrice] = useState(e0 && e0.priceUsdc > 0 ? String(e0.priceUsdc) : '')
  const [priceEdit, setPriceEdit] = useState(false)
  const [approval, setApproval] = useState(e0?.requireApproval ?? false)
  const [cap, setCap] = useState(e0?.capacity ? String(e0.capacity) : '')
  const [capEdit, setCapEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => ev.setCreateOpen(false)
  // what the ticket stub says (live in the preview, baked into the saved ticket)
  const whenText = (() => {
    const a = new Date(join(sd, st))
    const b = new Date(join(ed, et))
    const day = a.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    const t = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    return sd === ed ? `${day} · ${t(a)} – ${t(b)}` : `${day} ${t(a)} – ${b.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${t(b)}`
  })()
  const whereText = loc ? [loc.name, loc.address].filter(Boolean).join(', ') + (link ? ' · also online' : '') : link ? 'Online' : 'Add a location'
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', k)
    if (root.current && !reduced()) gsap.fromTo(root.current, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.5, ease: 'expo.out' })
    return () => window.removeEventListener('keydown', k)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async () => {
    setError(null)
    if (LIVE && !account) {
      useStore.getState().setAuthOpen(true)
      return toast('Sign in to create an event', 'violet')
    }
    const startsAt = join(sd, st)
    const endsAt = join(ed, et)
    if (title.trim().length < 2) return setError('Give your event a name.')
    if (!(endsAt > startsAt)) return setError('The end has to be after the start.')
    if (endsAt < Date.now()) return setError('That time is already over.')
    if (editing) return saveEdit(startsAt, endsAt)
    if (!loc && !link) return setError('Add a location or a virtual link.')
    const p = price.trim() ? Number(price) : 0
    if (!Number.isFinite(p) || p < 0) return setError('Ticket price must be a number in USDC.')
    const c = cap.trim() ? Math.floor(Number(cap)) : null
    if (c !== null && (!Number.isFinite(c) || c < 1)) return setError('Capacity must be 1 or more.')
    setBusy(true)
    // the exact design on screen → image (square cover, title baked in), body (the theme around it) and the whole
    // ticket as one picture (body + image card + stub) for the in-app ticket and the email
    let coverKey: string | null = null
    let artKey: string | null = null
    let bodyKey: string | null = null
    let demoUrl: string | null = null
    let demoBody: string | null = null
    try {
      await loadFont()
      const sq = render(specOf(cover, title), LIVE ? 1080 : 640, LIVE ? 1080 : 640)
      const body = render(bodySpecOf(design), LIVE ? 900 : 480, LIVE ? 1125 : 600)
      if (LIVE) {
        const ticket = document.createElement('canvas')
        ticket.width = 960
        ticket.height = 1200
        paintTicket(ticket, body, sq, { title: title.trim(), when: whenText, where: whereText })
        const [a, b, c] = await Promise.all([encode(sq).then(uploadCover), encode(ticket, true).then(uploadCover), encode(body).then(uploadCover)])
        const bad = [a, b, c].find((x) => !x.ok)
        if (bad && !bad.ok && bad.error === 'sign_in_required') throw new Error('sign_in_required')
        // storage down → the event is still created; tickets fall back to the generated art in the chosen colours
        if (a.ok && b.ok && c.ok) {
          coverKey = a.data.key
          artKey = b.data.key
          bodyKey = c.data.key
        } else console.warn('ticket design upload failed', bad && !bad.ok ? bad.error : '')
      } else {
        demoUrl = sq.toDataURL('image/webp', 0.8)
        demoBody = body.toDataURL('image/webp', 0.75)
      }
    } catch (e) {
      setBusy(false)
      const m = (e as Error).message
      return setError(m === 'sign_in_required' ? 'Sign in to create an event.' : "Couldn't save the ticket design. Try again.")
    }
    const r = await createEvent(
      {
        title: title.trim(),
        description: desc.trim(),
        theme: cover.style,
        coverKey,
        artKey,
        bodyKey,
        palette: paletteOfCover(cover),
        startsAt,
        endsAt,
        tz: tzName,
        venue: loc ? loc.name : 'Online',
        address: loc ? loc.address : '',
        lat: loc ? loc.lat : null,
        lng: loc ? loc.lng : null,
        virtualUrl: link ? (/^https?:\/\//i.test(link) ? link : `https://${link}`) : '',
        visibility,
        priceUsdc: p,
        requireApproval: approval,
        capacity: c,
      },
      { id: account?.id ?? 'demo', handle: (account?.handle ?? me.handle).replace(/^@/, ''), avatar: account?.avatar ?? me.avatar },
    )
    setBusy(false)
    if (!r.ok) {
      const why: Record<string, string> = { title: 'Give your event a name.', time: 'Check the start and end time.', location: 'Add a location or a virtual link.', priceUsdc: 'Check the ticket price.', capacity: 'Check the capacity.' }
      return setError(r.error === 'rate_limited' ? 'You created a lot of events today. Try again tomorrow.' : r.error === 'sign_in_required' ? 'Sign in to create an event.' : (r.field && why[r.field]) || "Couldn't create the event. Try again.")
    }
    const created = r.data.event
    if (!created) return
    if (loc) rememberPlace(loc)
    const e = { ...created, coverUrl: created.coverUrl ?? demoUrl, bodyUrl: created.bodyUrl ?? demoBody }
    ev.upsert(e)
    const v = toVEvent(e)
    const st0 = useStore.getState()
    if (v && e.visibility === 'public' && addExternalEvents(st0.city.id, [v])) st0.refreshCity()
    if (v) st0.flyTo(v.lng, v.lat, 16.4)
    toast(visibility === 'private' ? 'Private event created · share the link' : 'Event created · it is on the map', 'mint')
    ev.setCreateOpen(false)
    ev.openDetail(e)
  }

  /** Edit: save details; new images only if the design changed — or, when the name / time / place changed, a fresh
   *  ticket picture made from the current image + body so emailed tickets show the new details. */
  const saveEdit = async (startsAt: number, endsAt: number) => {
    const e = editing!
    const p = price.trim() ? Number(price) : 0
    if (!Number.isFinite(p) || p < 0) return setError('Ticket price must be a number in USDC.')
    const c = cap.trim() ? Math.floor(Number(cap)) : null
    if (c !== null && (!Number.isFinite(c) || c < 1)) return setError('Capacity must be 1 or more.')
    setBusy(true)
    const keys: { coverKey?: string; artKey?: string; bodyKey?: string; theme?: string; palette?: string[] } = {}
    try {
      await loadFont()
      if (LIVE && redesign) {
        const sq = render(specOf(cover, title), 1080, 1080)
        const body = render(bodySpecOf(design), 900, 1125)
        const ticket = document.createElement('canvas')
        ticket.width = 960
        ticket.height = 1200
        paintTicket(ticket, body, sq, { title: title.trim(), when: whenText, where: whereText })
        const [a, b, k] = await Promise.all([encode(sq).then(uploadCover), encode(ticket, true).then(uploadCover), encode(body).then(uploadCover)])
        if (a.ok && b.ok && k.ok) Object.assign(keys, { coverKey: a.data.key, artKey: b.data.key, bodyKey: k.data.key, theme: cover.style, palette: paletteOfCover(cover) })
        // storage down: the other changes are still saved, the old design stays
      } else if (LIVE && e.coverUrl && e.bodyUrl) {
        const changed = title.trim() !== e.title || startsAt !== e.startsAt || endsAt !== e.endsAt || (loc?.name ?? '') !== (e.lat !== null ? e.venue : '') || !!link !== !!e.virtualUrl
        if (changed) {
          const img = async (u: string) => {
            const r = await fetch(apiUrl(u), { credentials: 'include' })
            const bmp = await createImageBitmap(await r.blob())
            const c2 = document.createElement('canvas')
            c2.width = bmp.width
            c2.height = bmp.height
            c2.getContext('2d')!.drawImage(bmp, 0, 0)
            return c2
          }
          try {
            const [sq, body] = await Promise.all([img(e.coverUrl), img(e.bodyUrl)])
            const ticket = document.createElement('canvas')
            ticket.width = 960
            ticket.height = 1200
            paintTicket(ticket, body, sq, { title: title.trim(), when: whenText, where: whereText })
            const b = await uploadCover(await encode(ticket, true))
            if (b.ok) keys.artKey = b.data.key
          } catch {
            /* keep the old ticket picture rather than fail the edit */
          }
        }
      }
    } catch {
      setBusy(false)
      return setError("Couldn't save the new ticket design. Try again.")
    }
    const r = await updateEvent(
      e.id,
      {
        title: title.trim(),
        description: desc.trim(),
        theme: keys.theme ?? e.theme,
        startsAt,
        endsAt,
        tz: e.tz || tzName,
        venue: loc ? loc.name : 'Online',
        address: loc ? loc.address : '',
        lat: loc ? loc.lat : null,
        lng: loc ? loc.lng : null,
        virtualUrl: link ? (/^https?:\/\//i.test(link) ? link : `https://${link}`) : '',
        visibility,
        priceUsdc: p,
        requireApproval: approval,
        capacity: c,
        ...keys,
      },
      notify,
    )
    setBusy(false)
    if (!r.ok) {
      const why: Record<string, string> = { title: 'Give your event a name.', time: 'Check the start and end time.', location: 'Add a location or a virtual link.', priceUsdc: 'Check the ticket price.', capacity: 'Check the capacity.' }
      return setError(r.error === 'cancelled' ? 'This event was cancelled.' : ('field' in r && r.field && why[r.field]) || "Couldn't save the changes. Try again.")
    }
    const saved = r.data.event
    if (loc) rememberPlace(loc)
    ev.upsert(saved)
    const v = toVEvent(saved)
    const st0 = useStore.getState()
    if (v && saved.visibility === 'public' && addExternalEvents(st0.city.id, [v])) st0.refreshCity()
    toast(r.data.notified ? 'Saved · guests were emailed about the change' : 'Event updated', 'mint')
    ev.setCreateOpen(false)
    ev.openDetail(saved)
  }

  const row = 'flex items-center gap-3 px-4 py-3'
  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/70 backdrop-blur-md" role="dialog" aria-modal aria-label={editing ? 'Edit event' : 'Create event'} onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={root} className="ce-shell mx-auto my-0 min-h-full w-full max-w-[1000px] px-4 pt-4 pb-10 md:my-8 md:min-h-0 md:rounded-[28px] md:px-8 md:pt-8">
        <div className="mb-4 flex items-center justify-between md:hidden">
          <span className="text-[13px] font-semibold text-white">{editing ? 'Edit event' : 'Create event'}</span>
          <button onClick={close} className="glass-btn grid h-9 w-9 place-items-center !rounded-full !p-0" aria-label="Close"><Icon name="close" className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-6 md:grid-cols-[minmax(0,380px)_1fr] md:gap-8">
          {/* ── cover */}
          {redesign ? (
            <CoverDesigner value={design} onChange={setDesign} title={title} when={whenText} where={whereText} onError={(m) => toast(m, 'ember')} />
          ) : (
            <div>
              <div className="relative mx-auto aspect-square w-full max-w-[380px] overflow-hidden rounded-[22px] shadow-[0_20px_60px_rgba(0,0,0,.45)]" style={{ background: editing?.bodyUrl ? `center/cover no-repeat url("${apiUrl(editing.bodyUrl)}")` : coverCss(editing!) }}>
                {editing?.bodyUrl && editing.coverUrl && <div className="absolute inset-[9%] overflow-hidden rounded-[18px] shadow-[0_14px_36px_rgba(0,0,0,.45)]" style={{ background: coverCss(editing) }} />}
              </div>
              <button onClick={() => setRedesign(true)} className="ce-card mx-auto mt-3 flex w-full max-w-[380px] items-center justify-center gap-2 py-3 text-[14px] font-semibold text-white">
                <Icon name="image" className="h-4 w-4" />Change ticket design
              </button>
              <p className="mx-auto mt-1.5 max-w-[380px] text-center text-[11px] text-fog">Keeping the current design. A new name, time or place is updated on the ticket automatically.</p>
            </div>
          )}

          {/* ── form */}
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="ce-pill flex items-center gap-2 px-3 py-1.5 text-[13px] text-white/85">
                <Avatar id={account?.avatar ?? me.avatar} handle={account?.handle ?? me.handle} size={20} />
                {account ? `@${account.handle.replace(/^@/, '')}` : 'Personal Calendar'}
              </div>
              <label className="ce-pill relative flex items-center gap-1.5 px-3 py-1.5 text-[13px] text-white/85">
                <Icon name={visibility === 'public' ? 'globe' : 'lock'} className="h-3.5 w-3.5" />{visibility === 'public' ? 'Public' : 'Private'} <Icon name="chevronDown" className="h-3.5 w-3.5 text-fog" />
                <select aria-label="Visibility" value={visibility} onChange={(e) => setVisibility(e.target.value as 'public' | 'private')} className="absolute inset-0 cursor-pointer opacity-0">
                  <option value="public">Public · on the map</option>
                  <option value="private">Private · link only</option>
                </select>
              </label>
              <button onClick={close} className="glass-btn hidden h-9 w-9 place-items-center !rounded-full !p-0 md:grid" aria-label="Close"><Icon name="close" className="h-4 w-4" /></button>
            </div>

            <textarea
              autoFocus
              rows={1}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value.replace(/\n/g, ' '))
                e.target.style.height = 'auto'
                e.target.style.height = `${e.target.scrollHeight}px`
              }}
              maxLength={120}
              placeholder="Event Name"
              aria-label="Event name"
              className="ce-title mt-4 block w-full resize-none overflow-hidden bg-transparent text-white outline-none placeholder:text-white/35"
            />

            {/* time */}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <div className="ce-card flex-1 p-1.5">
                {(
                  [
                    ['Start', sd, setSd, st, setSt],
                    ['End', ed, setEd, et, setEt],
                  ] as const
                ).map(([label, d, setD, tm, setT], i) => (
                  <div key={label} className="flex items-center gap-2 py-1 pl-2.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${i ? 'border border-white/50' : 'bg-white/70'}`} />
                    <span className="w-12 shrink-0 text-[14px] text-white/85">{label}</span>
                    <label className="ce-field relative ml-auto min-w-0 flex-1 px-3 py-2 text-[14px] text-white">
                      {niceDate(d)}
                      <input type="date" aria-label={`${label} date`} value={d} onChange={(e) => e.target.value && setD(e.target.value)} className="absolute inset-0 opacity-0" />
                    </label>
                    <label className="ce-field relative w-[84px] shrink-0 px-3 py-2 text-center text-[14px] text-white">
                      {tm}
                      <input type="time" aria-label={`${label} time`} value={tm} onChange={(e) => e.target.value && setT(e.target.value)} className="absolute inset-0 opacity-0" />
                    </label>
                  </div>
                ))}
              </div>
              <div className="ce-card flex items-center gap-2 px-4 py-3 sm:w-[150px] sm:flex-col sm:items-start sm:justify-center">
                <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="globe" className="h-4 w-4" /></span>
                <span className="text-[13px] leading-tight text-white/85">
                  {gmt()}
                  <span className="block text-[12px] text-fog">{tzName.split('/').pop()?.replace(/_/g, ' ')}</span>
                </span>
              </div>
            </div>

            {/* location + virtual link (separate: an event can have both) */}
            <div className="ce-card mt-3 divide-y divide-white/[.07]">
              <PlaceField value={loc} onChange={setLoc} onLink={setLink} />
              <LinkField value={link} onChange={setLink} />
            </div>

            {/* description */}
            <div className="ce-card mt-3">
              {descOpen || desc ? (
                <textarea autoFocus={descOpen && !desc} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={4000} rows={4} placeholder="Who should come, what to bring, the plan…" aria-label="Description" className="w-full resize-y bg-transparent px-4 py-3 text-[14px] text-white outline-none placeholder:text-white/35" />
              ) : (
                <button className={`${row} w-full text-left`} onClick={() => setDescOpen(true)}>
                  <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="note" className="h-4 w-4" /></span>
                  <span className="text-[15px] text-white">Add Description</span>
                </button>
              )}
            </div>

            {/* options */}
            <div className="sec-h !mt-6">Event options</div>
            <div className="ce-card divide-y divide-white/[.07]">
              <div className={row}>
                <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="ticket" className="h-4 w-4" /></span>
                <span className="flex-1 text-[15px] text-white">Ticket Price</span>
                {priceEdit ? (
                  <span className="flex items-center gap-1.5">
                    <input autoFocus inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} onBlur={() => setPriceEdit(false)} placeholder="0" aria-label="Ticket price in USDC" className="input !w-24 !py-1.5 text-right" />
                    <span className="text-[12px] text-fog">USDC</span>
                  </span>
                ) : (
                  <button onClick={() => setPriceEdit(true)} className="text-[14px] text-fog hover:text-white"><span className="inline-ic">{Number(price) > 0 ? `${Number(price)} USDC` : 'Free'}<Icon name="edit" className="h-3.5 w-3.5" /></span></button>
                )}
              </div>
              <div className={row}>
                <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="lock" className="h-4 w-4" /></span>
                <span className="flex-1 text-[15px] text-white">Require Approval</span>
                <button role="switch" aria-checked={approval} aria-label="Require approval" onClick={() => setApproval((v) => !v)} className={`relative h-7 w-12 rounded-full transition ${approval ? 'bg-[#14f195]' : 'bg-white/15'}`}>
                  <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${approval ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
              <div className={row}>
                <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="users" className="h-4 w-4" /></span>
                <span className="flex-1 text-[15px] text-white">Capacity</span>
                {capEdit ? (
                  <input autoFocus inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^0-9]/g, ''))} onBlur={() => setCapEdit(false)} placeholder="∞" aria-label="Capacity" className="input !w-24 !py-1.5 text-right" />
                ) : (
                  <button onClick={() => setCapEdit(true)} className="text-[14px] text-fog hover:text-white"><span className="inline-ic">{cap ? cap : 'Unlimited'}<Icon name="edit" className="h-3.5 w-3.5" /></span></button>
                )}
              </div>
            </div>
            {Number(price) > 0 && <p className="mt-2 text-[11.5px] text-fog">Guests reserve a spot now. In-app USDC checkout is coming next; until then the host collects payment.</p>}

            {editing && (
              <div className="ce-card mt-3 flex items-center gap-3 px-4 py-3">
                <span aria-hidden className="ce-ico !h-8 !w-8 !rounded-[9px] text-white/85"><Icon name="mail" className="h-4 w-4" /></span>
                <span className="flex-1">
                  <span className="block text-[15px] text-white">Email guests about changes</span>
                  <span className="block text-[12px] text-fog">If the time, place or link changes, everyone going gets the new details</span>
                </span>
                <button role="switch" aria-checked={notify} aria-label="Email guests about changes" onClick={() => setNotify((v) => !v)} className={`relative h-7 w-12 shrink-0 rounded-full transition ${notify ? 'bg-[#14f195]' : 'bg-white/15'}`}>
                  <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${notify ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
            )}
            {error && <p className="mt-3 text-[13px] text-[#ff8a8a]">{error}</p>}
            <button onClick={submit} disabled={busy} className="mt-5 w-full rounded-2xl bg-white py-3.5 text-[16px] font-semibold text-black transition hover:bg-white/90 disabled:opacity-50">
              {editing ? (busy ? 'Saving…' : 'Save changes') : busy ? 'Creating…' : 'Create Event'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
