import { useEffect, useMemo, useState } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import { cityData } from '../data/mock'
import { fetchEvent, findLoaded, setGuest, useEvents, useInbox, type InboxRequest } from '../lib/userEvents'
import { markInboxSeen } from '../hooks/useEventInbox'
import { Avatar, Icon } from './bits'
import { reduced } from './bits'

type Item = { id: string; title: string; startsAt: number; endsAt: number; venue: string; cover: string; mine: boolean; status: string | null; opinion: boolean; lng: number | null; lat: number | null }
const DAY = 86400000
const startOfDay = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
const key = (t: number) => new Date(t).toDateString()
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

/** Calendar: your events (hosting / going) + what's on in this city, month grid + the chosen day's list. */
export default function CalendarSheet() {
  const open = useEvents((s) => s.calendarOpen)
  return open ? <Sheet /> : null
}

function Sheet() {
  const ev = useEvents.getState()
  const mine = useEvents((s) => s.mine)
  const near = useEvents((s) => s.near)
  const city = useStore((s) => s.city)
  const account = useStore((s) => s.account)
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [day, setDay] = useState(() => startOfDay(Date.now()))
  const [onlyMine, setOnlyMine] = useState(false)

  const inbox = useInbox()
  const toast = useStore((s) => s.toast)
  const [done, setDone] = useState<Record<string, string>>({})
  // what was unread when the calendar opened stays listed until it closes (marking seen happens on close)
  const [seenAtOpen] = useState(() => useInbox.getState().seen)
  const reqs = inbox.requests.filter((r) => r.status === 'pending' || r.status === 'waitlist' || r.createdAt > seenAtOpen)
  const fresh: typeof inbox.messages = [] // chat messages are announced on the Crews button, not here
  const ups = inbox.updates.filter((u) => u.updatedAt > seenAtOpen)
  // opening the calendar = you've seen the messages / approvals (pending requests stay until you decide)
  useEffect(() => () => markInboxSeen(), [])
  const decide = async (r: InboxRequest, status: 'going' | 'declined') => {
    const res = await setGuest(r.eventId, r.accountId, status)
    if (!res.ok) return toast(res.error === 'full' ? 'The event is full' : "Couldn't update", 'ember')
    setDone((d) => ({ ...d, [r.eventId + r.accountId]: status }))
    useInbox.getState().set({ requests: useInbox.getState().requests.map((x) => (x === r ? { ...x, status } : x)) })
    toast(status === 'going' ? `@${r.handle} approved` : `@${r.handle} declined`, status === 'going' ? 'mint' : undefined)
  }
  const openEvent = async (id: string) => {
    const u = findLoaded(id) ?? (await fetchEvent(id))
    if (u) ev.openDetail(u)
  }
  const openChat = (id: string) => {
    ev.setCalendarOpen(false)
    useStore.getState().openCrew(id)
  }

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && ev.setCalendarOpen(false)
    window.addEventListener('keydown', k)
    if (!reduced()) gsap.fromTo('.cal-sheet', { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'expo.out' })
    return () => window.removeEventListener('keydown', k)
  }, [ev])

  const items = useMemo(() => {
    const map = new Map<string, Item>()
    for (const e of cityData(city).events)
      map.set(e.id, { id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, venue: e.venue, cover: e.cover, mine: false, status: null, opinion: e.source === 'opinion', lng: e.lng, lat: e.lat })
    for (const e of [...near, ...mine]) {
      if (e.cancelled) continue
      const isMine = (!!account && e.hostId === account.id) || !!e.myStatus
      map.set(e.id, { id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, venue: e.lat === null ? 'Online' : e.venue, cover: '', mine: isMine, status: account && e.hostId === account.id ? 'Hosting' : e.myStatus, opinion: true, lng: e.lng, lat: e.lat })
    }
    return [...map.values()].filter((i) => !onlyMine || i.mine).sort((a, b) => a.startsAt - b.startsAt)
  }, [city, near, mine, account, onlyMine])

  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of items) {
      // multi-day events show on every day they run (capped at 31)
      for (let t = startOfDay(i.startsAt), n = 0; t < i.endsAt && n < 31; t += DAY, n++) {
        const k = key(t)
        m.set(k, [...(m.get(k) ?? []), i])
      }
    }
    return m
  }, [items])

  const cells = useMemo(() => {
    const first = month.getTime()
    const lead = (month.getDay() + 6) % 7 // Monday first
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
    return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => (i < lead || i >= lead + days ? null : first + (i - lead) * DAY))
  }, [month])

  const list = byDay.get(key(day)) ?? []
  const today = startOfDay(Date.now())
  const openItem = (i: Item) => {
    const u = i.opinion ? findLoaded(i.id) : null
    if (u) return ev.openDetail(u)
    const s = useStore.getState()
    ev.setCalendarOpen(false)
    s.selectEvent(i.id)
    s.setTab('events')
    if (i.lng !== null && i.lat !== null) s.flyTo(i.lng, i.lat, 16.4)
  }

  const row = (i: Item) => (
    <li key={i.id}>
      <button onClick={() => openItem(i)} className="ce-card flex w-full items-center gap-3 p-2.5 text-left hover:bg-white/[.06]">
        <span className="h-11 w-11 shrink-0 rounded-lg" style={{ background: i.cover || 'linear-gradient(135deg,#2b2d33,#8b8f99)' }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] text-white">{i.title}</span>
          <span className="block truncate text-[11.5px] text-fog">
            {new Date(i.startsAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {new Date(i.startsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {i.venue}
          </span>
        </span>
        {i.status && <span className="shrink-0 rounded-full border border-[#14f195]/40 px-2 py-0.5 text-[10.5px] text-[#14f195] capitalize">{i.status}</span>}
      </button>
    </li>
  )
  const now = Date.now()
  const upcoming = items.filter((i) => i.endsAt > now && !list.includes(i)).slice(0, 8)
  const goToday = () => {
    const d = new Date()
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1))
    setDay(startOfDay(d.getTime()))
  }
  const pickDay = (t: number) => {
    setDay(t)
    // phones: bring the day's list into view
    if (window.innerWidth < 768) requestAnimationFrame(() => document.getElementById('cal-day')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  return (
    <div className="fixed inset-0 z-[57] flex items-end justify-center bg-black/55 backdrop-blur-sm md:items-center md:p-6" role="dialog" aria-modal aria-label="Calendar" onClick={(e) => e.target === e.currentTarget && ev.setCalendarOpen(false)}>
      <div className="cal-sheet ce-shell flex max-h-[92dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[26px] md:max-h-[min(86vh,720px)] md:max-w-[920px] md:rounded-[26px]">
        <header className="flex shrink-0 items-center gap-2 px-5 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] tracking-[0.25em] text-fog uppercase">{city.name} · calendar</div>
            <h2 className="font-display truncate text-[19px] font-semibold whitespace-nowrap text-white sm:text-[22px]">{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</h2>
          </div>
          <button className="glass-btn h-9 shrink-0 !rounded-full !px-3 !py-0 text-[12px]" onClick={goToday}>Today</button>
          <button className="glass-btn grid h-9 w-9 place-items-center !rounded-full !p-0" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="arrowLeft" className="h-4 w-4" /></button>
          <button className="glass-btn grid h-9 w-9 place-items-center !rounded-full !p-0" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="arrowRight" className="h-4 w-4" /></button>
          <button className="glass-btn grid h-9 w-9 place-items-center !rounded-full !p-0" aria-label="Close" onClick={() => ev.setCalendarOpen(false)}><Icon name="close" className="h-4 w-4" /></button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto md:grid md:grid-cols-[minmax(0,1fr)_340px] md:overflow-hidden">
          <div className="scroll-thin px-4 pb-4 md:overflow-y-auto">
        {(reqs.length > 0 || fresh.length > 0 || ups.length > 0) && (
              <div className="scroll-thin mb-3 max-h-[30vh] overflow-y-auto rounded-2xl border border-white/[.08] bg-white/[.03] p-2">
                <div className="inline-ic px-1.5 pb-1.5 text-[10px] font-semibold tracking-[0.22em] text-fog uppercase"><Icon name="bell" className="h-3.5 w-3.5" />Inbox</div>
                <ul className="space-y-1">
                  {reqs.map((r) => {
                    const d = done[r.eventId + r.accountId] ?? (r.status === 'going' ? 'going' : r.status === 'declined' ? 'declined' : null)
                    return (
                      <li key={'r' + r.eventId + r.accountId} className="flex items-center gap-2 rounded-xl px-1.5 py-1.5">
                        <Avatar id={r.avatar} handle={r.handle} size={26} />
                        <button onClick={() => openEvent(r.eventId)} className="min-w-0 flex-1 text-left">
                          <span className="block truncate text-[13px] text-white">@{r.handle} {r.status === 'going' ? 'is going' : r.status === 'waitlist' ? 'joined the waitlist' : 'asked to join'}</span>
                          <span className="block truncate text-[11px] text-fog">{r.eventTitle}</span>
                        </button>
                        {d ? (
                          <span className={`inline-ic shrink-0 text-[11.5px] ${d === 'going' ? 'text-[#14f195]' : 'text-fog'}`}><Icon name={d === 'going' ? 'check' : 'close'} className="h-3.5 w-3.5" />{d === 'going' ? 'going' : 'declined'}</span>
                        ) : (
                          <>
                            <button onClick={() => decide(r, 'going')} className="chip !border-[#14f195]/50 !px-2.5 !text-[#14f195]">Approve</button>
                            <button onClick={() => decide(r, 'declined')} className="chip !px-2.5">Decline</button>
                          </>
                        )}
                      </li>
                    )
                  })}
                  {ups.map((u) => (
                    <li key={'u' + u.eventId}>
                      <button onClick={() => openEvent(u.eventId)} className="flex w-full items-center gap-2 rounded-xl px-1.5 py-1.5 text-left hover:bg-white/[.05]">
                        <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-white/[.08]"><Icon name={u.status === 'going' ? 'check' : 'close'} className="h-3.5 w-3.5" /></span>
                        <span className="min-w-0 flex-1 truncate text-[13px] text-white">{u.status === 'going' ? "You're approved for" : 'Not approved for'} {u.eventTitle}</span>
                      </button>
                    </li>
                  ))}
                  {fresh.slice(0, 8).map((m) => (
                    <li key={'m' + m.id}>
                      <button onClick={() => openChat(m.eventId)} className="flex w-full items-center gap-2 rounded-xl px-1.5 py-1.5 text-left hover:bg-white/[.05]">
                        <Avatar id={m.avatar} handle={m.handle} size={26} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] text-white">@{m.handle}: <span className="text-white/75">{m.text}</span></span>
                          <span className="block truncate text-[11px] text-fog">{m.eventTitle} · open chat</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid grid-cols-7 text-center text-[10.5px] tracking-widest text-fog uppercase">
              {WEEK.map((w) => <div key={w} className="py-1">{w}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((t, i) => {
                if (t === null) return <div key={i} />
                const its = byDay.get(key(t)) ?? []
                const sel = t === day
                return (
                  <button key={i} onClick={() => pickDay(t)} aria-pressed={sel} aria-label={`${new Date(t).toDateString()}, ${its.length} events`} className={`relative flex h-11 flex-col items-center justify-center rounded-xl text-[13px] transition md:h-12 ${sel ? 'bg-white text-black' : t === today ? 'text-white ring-1 ring-white/40' : t < today ? 'text-white/35 hover:bg-white/[.05]' : 'text-white/85 hover:bg-white/[.07]'}`}>
                    {new Date(t).getDate()}
                    {its.length > 0 && (
                      <span className="absolute bottom-1 flex gap-0.5">
                        {its.some((x) => x.mine) && <span className={`h-1 w-1 rounded-full ${sel ? 'bg-black' : 'bg-[#14f195]'}`} />}
                        {its.some((x) => !x.mine) && <span className={`h-1 w-1 rounded-full ${sel ? 'bg-black/50' : 'bg-white/55'}`} />}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="chip" data-on={!onlyMine} onClick={() => setOnlyMine(false)}>All in {city.name}</button>
              <button className="chip" data-on={onlyMine} onClick={() => setOnlyMine(true)}><span className="h-1.5 w-1.5 rounded-full bg-[#14f195]" /> Mine</button>
              <button onClick={() => { ev.setCalendarOpen(false); ev.setCreateOpen(true) }} className="ml-auto rounded-full bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-black">+ Create event</button>
            </div>
          </div>
          <div id="cal-day" className="scroll-thin border-t border-white/[.08] px-4 py-3 md:overflow-y-auto md:border-t-0 md:border-l">
            <div className="mb-2 text-[12px] font-medium text-white/80">{new Date(day).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            {list.length === 0 ? (
              <p className="py-3 text-center text-[13px] text-fog">Nothing on this day{onlyMine ? ' for you' : ''}.</p>
            ) : (
              <ul className="space-y-2">{list.map(row)}</ul>
            )}
            {upcoming.length > 0 && (
              <>
                <div className="mt-5 mb-2 text-[10px] tracking-[0.22em] text-fog uppercase">Coming up{onlyMine ? ' · mine' : ''}</div>
                <ul className="space-y-2">{upcoming.map(row)}</ul>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
