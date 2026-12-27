import { create } from 'zustand'
import { LIVE } from './api'
import type { VEvent } from './types'

/** Events people create in OPINION (Luma-style). Server: worker/src/events.ts. Demo build keeps them in localStorage. */
export type GuestStatus = 'going' | 'pending' | 'waitlist' | 'declined'
export type UEvent = {
  id: string
  source: 'opinion'
  hostId: string
  host: string
  hostAvatar: string
  title: string
  description: string
  /** cover style id (lib/coverArt STYLES); older events: a CSS theme id */
  theme: string
  coverUrl: string | null
  /** ticket body (theme around the image); null for older events */
  bodyUrl?: string | null
  startsAt: number
  endsAt: number
  tz: string
  venue: string
  address: string
  lat: number | null
  lng: number | null
  virtualUrl: string
  visibility: 'public' | 'private'
  priceUsdc: number
  requireApproval: boolean
  capacity: number | null
  cancelled: boolean
  going: number
  myStatus: GuestStatus | null
}
export type NewEvent = Pick<UEvent, 'title' | 'description' | 'theme' | 'startsAt' | 'endsAt' | 'tz' | 'venue' | 'address' | 'lat' | 'lng' | 'virtualUrl' | 'visibility' | 'priceUsdc' | 'requireApproval' | 'capacity'> & { coverKey?: string | null; artKey?: string | null; bodyKey?: string | null; palette?: string[] | null }
export type Guest = { accountId: string; handle: string; avatar: string; status: GuestStatus; createdAt: number }

// ── cover themes (pure CSS, so they also work as the map/event-card cover)
export type ThemeId = 'minimal' | 'stripes' | 'grid' | 'aurora' | 'mono' | 'sunset' | 'ink' | 'dots'
export const THEMES: { id: ThemeId; label: string; css: string; ink: string }[] = [
  { id: 'minimal', label: 'Minimal', css: 'radial-gradient(120% 90% at 30% 20%, #f6f4ef 0%, #e4e1d9 55%, #cfcbc1 100%)', ink: '#141414' },
  { id: 'stripes', label: 'Stripes', css: 'repeating-linear-gradient(90deg, #f3e7c8 0 9%, #2f8fc6 9% 18%)', ink: '#141414' },
  { id: 'grid', label: 'Grid', css: 'linear-gradient(rgba(255,255,255,.09) 1px, transparent 1px) 0 0/22px 22px, linear-gradient(90deg, rgba(255,255,255,.09) 1px, transparent 1px) 0 0/22px 22px, linear-gradient(160deg, #15171c, #262a33)', ink: '#ffffff' },
  { id: 'aurora', label: 'Aurora', css: 'radial-gradient(80% 70% at 20% 15%, #9945ff 0%, transparent 60%), radial-gradient(70% 70% at 85% 85%, #14f195 0%, transparent 60%), #0b0b10', ink: '#ffffff' },
  { id: 'mono', label: 'Mono', css: 'linear-gradient(145deg, #050505 0%, #2b2d33 55%, #8b8f99 100%)', ink: '#ffffff' },
  { id: 'sunset', label: 'Sunset', css: 'linear-gradient(170deg, #ffcf70 0%, #ff7a59 45%, #b8336a 100%)', ink: '#1a0b10' },
  { id: 'ink', label: 'Ink', css: 'radial-gradient(90% 80% at 50% 0%, #1f3a5f 0%, #0c1626 60%, #05080f 100%)', ink: '#ffffff' },
  { id: 'dots', label: 'Dots', css: 'radial-gradient(circle, rgba(20,20,20,.85) 2px, transparent 2.5px) 0 0/18px 18px, #efeee9', ink: '#141414' },
]
export const theme = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0]!
export const coverCss = (e: Pick<UEvent, 'theme' | 'coverUrl'>) => (e.coverUrl ? `center/cover no-repeat url("${e.coverUrl.startsWith('/api/') ? BASE + e.coverUrl : e.coverUrl}")` : theme(e.theme).css)

/** Shape the map, the Events tab and the beacons already understand. */
export function toVEvent(e: UEvent): VEvent | null {
  if (e.lat === null || e.lng === null || e.cancelled) return null
  const now = Date.now()
  return {
    id: e.id,
    title: e.title,
    host: e.host,
    venue: e.venue || 'Pinned location',
    lat: e.lat,
    lng: e.lng,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    status: now >= e.startsAt && now <= e.endsAt ? 'live' : 'upcoming',
    cover: coverCss(e),
    lumaUrl: eventLink(e.id),
    attendees: e.going,
    source: 'opinion',
  }
}

export const eventLink = (id: string) => `${location.origin}/?event=${id}`
export const icsUrl = (id: string) => `/api/events/${id}/ics`
const gDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
export const googleCalUrl = (e: UEvent) =>
  `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(e.title)}&dates=${gDate(e.startsAt)}/${gDate(e.endsAt)}&details=${encodeURIComponent(
    [e.description, `Hosted by @${e.host} on OPINION`, eventLink(e.id)].filter(Boolean).join('\n\n'),
  )}&location=${encodeURIComponent(e.virtualUrl || [e.venue, e.address].filter(Boolean).join(', '))}`

/** Build the .ics in the browser (demo build has no server, and it lets "Add to calendar" work offline). */
export function icsBlobUrl(e: UEvent): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OPINION//Events//EN', 'BEGIN:VEVENT',
    `UID:${e.id}@useopinion.io`, `DTSTAMP:${gDate(Date.now())}`, `DTSTART:${gDate(e.startsAt)}`, `DTEND:${gDate(e.endsAt)}`,
    `SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc([e.description, eventLink(e.id)].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${esc(e.virtualUrl || [e.venue, e.address].filter(Boolean).join(', '))}`, `URL:${eventLink(e.id)}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n')
  return URL.createObjectURL(new Blob([body + '\r\n'], { type: 'text/calendar' }))
}

// ── API (live) / localStorage (demo)
const RAW = import.meta.env.VITE_API_URL as string | undefined
const BASE = (RAW ?? '').replace(/\/$/, '')
const DEMO_KEY = 'opinion:myEvents'
const demoAll = (): UEvent[] => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_KEY) ?? '[]') as UEvent[]
  } catch {
    return []
  }
}
const demoSave = (l: UEvent[]) => {
  try {
    localStorage.setItem(DEMO_KEY, JSON.stringify(l))
  } catch {
    /* private mode */
  }
}
async function call<T>(path: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string; field?: string; status: number }> {
  try {
    const r = await fetch(`${BASE}${path}`, { credentials: 'include', ...init, headers: init?.body && !(init.body instanceof FormData) ? { 'content-type': 'application/json', ...init.headers } : init?.headers })
    const d = (await r.json().catch(() => ({}))) as T & { error?: string; field?: string }
    return r.ok ? { ok: true, data: d } : { ok: false, error: d.error ?? 'error', field: d.field, status: r.status }
  } catch {
    return { ok: false, error: 'offline', status: 0 }
  }
}

export async function createEvent(v: NewEvent, me: { id: string; handle: string; avatar: string }) {
  if (!LIVE) {
    const e: UEvent = { ...v, id: crypto.randomUUID(), source: 'opinion', hostId: me.id, host: me.handle, hostAvatar: me.avatar, coverUrl: null, cancelled: false, going: 1, myStatus: 'going' }
    demoSave([...demoAll(), e])
    return { ok: true as const, data: { event: e } }
  }
  return call<{ event: UEvent }>('/api/events/create', { method: 'POST', body: JSON.stringify(v) })
}
/** Host edits an event. Cover keys omitted → the current ticket design is kept. `notify` → email guests about time/place changes. */
export async function updateEvent(id: string, v: Partial<NewEvent> & Omit<NewEvent, 'coverKey' | 'artKey' | 'bodyKey' | 'palette'>, notify: boolean) {
  if (!LIVE) {
    let e: UEvent | null = null
    demoSave(demoAll().map((x) => (x.id === id ? (e = { ...x, ...v, coverUrl: x.coverUrl }) : x)))
    return e ? { ok: true as const, data: { event: e as UEvent, notified: false } } : { ok: false as const, error: 'not_found', status: 404 }
  }
  return call<{ event: UEvent; notified: boolean }>(`/api/events/${id}/update`, { method: 'POST', body: JSON.stringify({ ...v, notify }) })
}
export async function uploadCover(file: Blob) {
  const f = new FormData()
  f.append('file', file, file.type === 'image/webp' ? 'cover.webp' : 'cover.jpg')
  return call<{ key: string; url: string }>('/api/events/cover', { method: 'POST', body: f })
}
export async function fetchNear(lat: number, lng: number): Promise<UEvent[]> {
  if (!LIVE) return demoAll().filter((e) => e.visibility === 'public' && !e.cancelled && e.endsAt > Date.now())
  const r = await call<{ events: UEvent[] }>(`/api/events/near?lat=${lat}&lng=${lng}&r=40`)
  return r.ok ? r.data.events : []
}
export async function fetchMine(): Promise<UEvent[] | null> {
  if (!LIVE) return demoAll()
  const r = await call<{ events: UEvent[] }>('/api/events/mine')
  return r.ok ? r.data.events : null
}
export async function fetchEvent(id: string): Promise<UEvent | null> {
  if (!LIVE) return demoAll().find((e) => e.id === id) ?? null
  const r = await call<{ event: UEvent }>(`/api/events/${id}`)
  return r.ok ? r.data.event : null
}
export async function rsvp(id: string, going: boolean) {
  if (!LIVE) {
    const l = demoAll().map((e) => (e.id === id ? { ...e, myStatus: going ? ('going' as const) : null, going: e.going + (going ? 1 : -1) } : e))
    demoSave(l)
    return { ok: true as const, data: { status: going ? ('going' as GuestStatus) : null } }
  }
  return call<{ status: GuestStatus | null }>(`/api/events/${id}/rsvp`, { method: 'POST', body: JSON.stringify({ going }) })
}
export const fetchGuests = (id: string) => (LIVE ? call<{ guests: Guest[] }>(`/api/events/${id}/guests`) : Promise.resolve({ ok: true as const, data: { guests: [] as Guest[] } }))
export const setGuest = (id: string, acc: string, status: 'going' | 'declined') => call<{ ok: true }>(`/api/events/${id}/guests/${acc}`, { method: 'POST', body: JSON.stringify({ status }) })
export async function cancelEvent(id: string) {
  if (!LIVE) {
    demoSave(demoAll().map((e) => (e.id === id ? { ...e, cancelled: true } : e)))
    return { ok: true as const, data: {} }
  }
  return call<{ ok: true }>(`/api/events/${id}/cancel`, { method: 'POST' })
}

// ── UI state for the create sheet, the calendar and the event page
type S = {
  createOpen: boolean
  /** where "Create event" was started from (a hex) → prefilled location */
  createPreset: { lat: number; lng: number; name: string } | null
  /** set when the sheet edits an existing event instead of creating one */
  editing: UEvent | null
  editEvent: (e: UEvent) => void
  calendarOpen: boolean
  detail: UEvent | null
  mine: UEvent[]
  near: UEvent[]
  setCreateOpen: (v: boolean, preset?: { lat: number; lng: number; name: string } | null) => void
  setCalendarOpen: (v: boolean) => void
  openDetail: (e: UEvent | null) => void
  upsert: (e: UEvent) => void
  setMine: (l: UEvent[]) => void
  setNear: (l: UEvent[]) => void
}
export const useEvents = create<S>((set, get) => ({
  createOpen: false,
  createPreset: null,
  editing: null,
  editEvent: (editing) => set({ createOpen: true, createPreset: null, editing }),
  calendarOpen: false,
  detail: null,
  mine: [],
  near: [],
  setCreateOpen: (createOpen, preset = null) => set({ createOpen, createPreset: createOpen ? preset : null, editing: null }),
  setCalendarOpen: (calendarOpen) => set({ calendarOpen }),
  openDetail: (detail) => set({ detail }),
  upsert: (e) => {
    const rep = (l: UEvent[]) => (l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [...l, e])
    const mineToo = e.myStatus || get().mine.some((x) => x.id === e.id)
    set({ near: e.visibility === 'public' ? rep(get().near) : get().near, mine: mineToo ? rep(get().mine) : get().mine, detail: get().detail?.id === e.id ? e : get().detail })
  },
  setMine: (mine) => set({ mine }),
  setNear: (near) => set({ near }),
}))
/** Look an OPINION-created event up by id across what's loaded. */
export const findLoaded = (id: string) => useEvents.getState().near.find((e) => e.id === id) ?? useEvents.getState().mine.find((e) => e.id === id) ?? null

// ── event crew chat + host/guest inbox (live only; the demo build keeps crew chat local)
export type EventMsg = { id: string; eventId: string; accountId: string; handle: string; avatar: string; text: string; createdAt: number; eventTitle?: string }
export type InboxRequest = { eventId: string; eventTitle: string; accountId: string; handle: string; avatar: string; status: GuestStatus; createdAt: number }
export type InboxUpdate = { eventId: string; eventTitle: string; status: GuestStatus; updatedAt: number }
export type Member = { accountId: string; handle: string; avatar: string }
export const isOpinionEventId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
export const fetchMessages = (id: string, after = 0) => call<{ messages: EventMsg[] }>(`/api/events/${id}/messages${after ? `?after=${after}` : ''}`)
export const postMessage = (id: string, text: string) => call<{ message: EventMsg }>(`/api/events/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) })
export const fetchMembers = (id: string) => call<{ host: Member; guests: (Member & { status: GuestStatus })[] }>(`/api/events/${id}/members`)
export const fetchInbox = (since: number) => call<{ now: number; requests: InboxRequest[]; messages: EventMsg[]; updates: InboxUpdate[] }>(`/api/events/inbox?since=${since}`)

/** seen = calendar inbox last opened · crewSeen = per event chat, last message read (`_base`: when tracking started) */
type Inbox = { requests: InboxRequest[]; messages: EventMsg[]; updates: InboxUpdate[]; seen: number; crewSeen: Record<string, number> }
export const useInbox = create<Inbox & { set: (p: Partial<Inbox>) => void }>((set) => ({ requests: [], messages: [], updates: [], seen: 0, crewSeen: {}, set: (p) => set(p) }))
/** 📅 badge: join requests waiting for you + approvals you haven't seen. */
export const inboxCount = (i: Inbox) => i.requests.filter((r) => r.status === 'pending' || r.status === 'waitlist').length + i.updates.filter((u) => u.updatedAt > i.seen).length
const crewMark = (i: Inbox, eventId: string) => i.crewSeen[eventId] ?? i.crewSeen._base ?? 0
/** Unread event-chat messages (all events, or one). */
export const crewUnread = (i: Inbox, eventId?: string) => i.messages.filter((m) => (!eventId || m.eventId === eventId) && m.createdAt > crewMark(i, m.eventId)).length

// ── tickets (QR at the door, Apple / Google Wallet). Server: worker/src/tickets.ts
export type Ticket = {
  code: string
  short: string
  holder: string
  valid: boolean
  checkedInAt: number | null
  isHost: boolean
  qr: string
  art: string
  /** the event image and the ticket body (null for older events) */
  cover?: string | null
  body?: string | null
  wallet: string | null
  appleWallet: string | null
  googleWallet: string | null
  event: { id: string; title: string; host: string; startsAt: number; endsAt: number; tz: string; venue: string; address: string; lat: number | null; lng: number | null; virtualUrl: string; priceUsdc: number; cancelled: boolean }
}
export const apiUrl = (p: string) => `${BASE}${p}`
export const fetchTicket = (code: string) => call<{ ticket: Ticket }>(`/api/tickets/${code}`)
export const fetchMyTicket = (eventId: string) => call<{ ticket: Ticket }>(`/api/tickets/mine?event=${eventId}`)
export const fetchTickets = () => call<{ tickets: Ticket[] }>('/api/tickets/list')
/** Which wallet this device uses: Apple (iPhone / iPad / Mac Safari), Google (Android), or unknown. */
export const deviceWallet = (): 'apple' | 'google' | null => {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua))) return 'apple'
  if (/Android/.test(ua)) return 'google'
  return null
}
/** Host: email invitations (Register button) or stamp + email tickets straight away. */
export const sendInvites = (id: string, emails: string, kind: 'invite' | 'ticket', name?: string) =>
  call<{ ok: true; sent: string[]; skipped: string[]; invalid: string[] }>(`/api/events/${id}/invite`, { method: 'POST', body: JSON.stringify({ emails, kind, name }) })
export type CheckinGuest = { accountId: string; handle: string; avatar: string; status: string; short: string | null; checkedInAt: number | null }
export type CheckinResult = { result: 'checked_in' | 'already' | 'not_valid' | 'wrong_event' | 'not_found'; holder?: string; at?: number; eventTitle?: string }
export const fetchCheckins = (id: string) => call<{ going: number; checkedIn: number; guests: CheckinGuest[] }>(`/api/events/${id}/checkins`)
export const checkinGuest = (id: string, body: { code?: string; short?: string; accountId?: string }) => call<CheckinResult>(`/api/events/${id}/checkin`, { method: 'POST', body: JSON.stringify(body) })
export const checkIn = (code: string) => call<{ ok: true; at: number; holder: string }>(`/api/tickets/${code}/checkin`, { method: 'POST' })
export const useTicket = create<{ code: string | null; open: (code: string | null) => void }>((set) => ({ code: null, open: (code) => set({ code }) }))
