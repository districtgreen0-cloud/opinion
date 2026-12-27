import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { linkProvider } from '../lib/coverArt'
import { LIVE } from '../lib/api'
import { apiUrl, cancelEvent, fetchMyTicket, sendInvites, useTicket, coverCss, eventLink, fetchGuests, googleCalUrl, icsBlobUrl, icsUrl, rsvp, setGuest, theme, useEvents, type Guest, type UEvent } from '../lib/userEvents'
import { Avatar, Icon } from './bits'
import CheckinScanner from './CheckinScanner'

const when = (e: UEvent) => {
  const s = new Date(e.startsAt)
  const en = new Date(e.endsAt)
  const day = s.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  const t = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const sameDay = s.toDateString() === en.toDateString()
  return { day, time: `${t(s)} – ${sameDay ? t(en) : `${en.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${t(en)}`}` }
}
const STATUS: Record<string, [string, string]> = { going: ['check', "You're going"], pending: ['hourglass', 'Waiting for approval'], waitlist: ['hourglass', 'On the waitlist'], declined: ['close', 'Not approved'] }

/** One OPINION event: cover, details, RSVP, add to calendar, share; hosts also see guests (approve / decline) and can cancel. */
export default function EventPage() {
  const e = useEvents((s) => s.detail)
  return e ? <Page e={e} /> : null
}

function Page({ e }: { e: UEvent }) {
  const ev = useEvents.getState()
  const account = useStore((s) => s.account)
  const toast = useStore((s) => s.toast)
  const [busy, setBusy] = useState(false)
  const [guests, setGuests] = useState<Guest[] | null>(null)
  const [calOpen, setCalOpen] = useState(false)
  const [scan, setScan] = useState(false)
  const [mail, setMail] = useState<null | 'invite' | 'ticket'>(null)
  const [mailTo, setMailTo] = useState('')
  const [mailName, setMailName] = useState('')
  const [mailBusy, setMailBusy] = useState(false)
  const sendMail = async () => {
    if (!mail || !mailTo.trim()) return
    setMailBusy(true)
    const r = await sendInvites(e.id, mailTo, mail, mailName)
    setMailBusy(false)
    if (!r.ok) return toast(r.error === 'daily_limit' ? 'Daily email limit reached (200)' : r.error === 'too_many' ? 'Up to 25 emails at once' : r.error === 'invalid' ? 'Add at least one email' : "Couldn't send", 'ember')
    const { sent, skipped, invalid } = r.data
    const parts = [sent.length && `${mail === 'ticket' ? 'Ticket' : 'Invite'}${sent.length > 1 ? 's' : ''} sent to ${sent.length}`, skipped.length && `${skipped.length} already sent`, invalid.length && `${invalid.length} invalid`].filter(Boolean)
    toast(parts.join(' · ') || 'Nothing sent', sent.length ? 'mint' : 'ember')
    if (sent.length) {
      setMailTo('')
      setMailName('')
      if (mail === 'ticket') {
        ev.upsert({ ...e, going: e.going + sent.length })
        fetchGuests(e.id).then((x) => x.ok && setGuests(x.data.guests))
      }
    }
  }
  const isHost = !!account && account.id === e.hostId
  const w = when(e)
  const full = e.capacity !== null && e.going >= e.capacity
  const ended = e.endsAt < Date.now()

  useEffect(() => {
    if (!isHost || !LIVE) return
    const pull = () => fetchGuests(e.id).then((r) => r.ok && setGuests(r.data.guests))
    pull()
    const id = setInterval(pull, 15_000) // new requests show up while the page is open
    return () => clearInterval(id)
  }, [isHost, e.id])
  useEffect(() => {
    const k = (x: KeyboardEvent) => x.key === 'Escape' && ev.openDetail(null)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [ev])

  const go = async (going: boolean) => {
    if (LIVE && !account) {
      useStore.getState().setAuthOpen(true)
      return toast('Sign in to register', 'violet')
    }
    setBusy(true)
    const r = await rsvp(e.id, going)
    setBusy(false)
    if (!r.ok) return toast(r.error === 'declined' ? 'The host did not approve this registration' : r.error === 'ended' ? 'This event is over' : "Couldn't update your RSVP", 'ember')
    const st = r.data.status
    ev.upsert({ ...e, myStatus: st, going: e.going + (st === 'going' && e.myStatus !== 'going' ? 1 : !st && e.myStatus === 'going' ? -1 : 0) })
    toast(st === 'going' ? "You're going · added to your calendar" : st === 'pending' ? 'Request sent · the host will approve' : st === 'waitlist' ? 'Event is full · you are on the waitlist' : 'RSVP removed', st ? 'mint' : undefined)
  }
  const share = async () => {
    const url = eventLink(e.id)
    try {
      if (navigator.share) await navigator.share({ title: e.title, url })
      else {
        await navigator.clipboard.writeText(url)
        toast('Link copied', 'mint')
      }
    } catch {
      /* dismissed */
    }
  }
  const decide = async (g: Guest, status: 'going' | 'declined') => {
    const r = await setGuest(e.id, g.accountId, status)
    if (!r.ok) return toast(r.error === 'full' ? 'The event is full' : "Couldn't update the guest", 'ember')
    setGuests((l) => l?.map((x) => (x.accountId === g.accountId ? { ...x, status } : x)) ?? null)
    if (status === 'going') ev.upsert({ ...e, going: e.going + 1 })
  }
  const cancel = async () => {
    if (!confirm('Cancel this event? Guests will see it as cancelled.')) return
    const r = await cancelEvent(e.id)
    if (!r.ok) return toast("Couldn't cancel", 'ember')
    ev.upsert({ ...e, cancelled: true })
    toast('Event cancelled')
  }
  const where = e.lat !== null ? e.venue : 'Online'
  const ics = LIVE ? icsUrl(e.id) : icsBlobUrl(e)

  return (
    <div className="fixed inset-0 z-[58] overflow-y-auto bg-black/60 backdrop-blur-sm" role="dialog" aria-modal aria-label={e.title} onClick={(x) => x.target === x.currentTarget && ev.openDetail(null)}>
      <div className="ce-shell mx-auto min-h-full w-full max-w-[560px] md:my-10 md:min-h-0 md:rounded-[28px]">
        <div className="relative aspect-[16/10] w-full overflow-hidden md:rounded-t-[28px]" style={{ background: e.bodyUrl ? `center/cover no-repeat url("${apiUrl(e.bodyUrl)}")` : coverCss(e) }}>
          {e.bodyUrl && e.coverUrl && (
            // ticket design: the body around, the event image as the card in the middle
            <div className="absolute inset-0 grid place-items-center p-[6%]">
              <div className="aspect-square h-full overflow-hidden rounded-[18px] shadow-[0_14px_40px_rgba(0,0,0,.5)]" style={{ background: coverCss(e) }} />
            </div>
          )}
          {!e.coverUrl && (
            <div className="absolute inset-0 grid place-items-center p-8 text-center">
              <span className="ce-invite !text-[clamp(22px,6vw,34px)]" style={{ color: theme(e.theme).ink }}>{e.title}</span>
            </div>
          )}
          <button onClick={() => ev.openDetail(null)} className="absolute top-3 right-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur" aria-label="Close"><Icon name="close" className="h-4 w-4" /></button>
          {e.cancelled && <div className="absolute top-3 left-3 rounded-full bg-[#ff5a5a] px-3 py-1 text-[11px] font-semibold tracking-widest text-black uppercase">Cancelled</div>}
        </div>
        <div className="p-5 md:p-6">
          <div className="flex items-center gap-2 text-[12px] text-fog">
            <Avatar id={e.hostAvatar} handle={e.host} size={18} /> Hosted by <span className="text-white/85">@{e.host}</span>
            {e.visibility === 'private' && <span className="ml-auto rounded-full border border-white/15 px-2 py-0.5 text-[10.5px] inline-ic"><Icon name="lock" className="h-3 w-3" />Private</span>}
          </div>
          <h2 className="font-display mt-2 text-[26px] leading-tight font-semibold text-white">{e.title}</h2>

          <div className="mt-4 space-y-3">
            <div className="flex items-start gap-3">
              <span className="ce-ico"><Icon name="calendar" className="h-[18px] w-[18px]" /></span>
              <div>
                <div className="text-[14.5px] text-white">{w.day}</div>
                <div className="text-[12.5px] text-fog">{w.time}</div>
              </div>
            </div>
            {e.lat !== null && e.lng !== null && (
              <div className="flex items-start gap-3">
                <span className="ce-ico"><Icon name="pin" className="h-[18px] w-[18px]" /></span>
                <div className="min-w-0">
                  <div className="truncate text-[14.5px] text-white">{where}</div>
                  <button
                    className="text-left text-[12.5px] text-fog hover:text-white"
                    onClick={() => {
                      useStore.getState().flyTo(e.lng!, e.lat!, 16.8)
                      ev.openDetail(null)
                    }}
                  >
                    <span className="inline-ic">{e.address || 'Show on map'} <Icon name="external" className="h-3 w-3" /></span>
                  </button>
                </div>
              </div>
            )}
            {e.virtualUrl && (
              <div className="flex items-start gap-3">
                <span className="ce-ico"><Icon name="monitor" className="h-[18px] w-[18px]" /></span>
                <div className="min-w-0">
                  <div className="truncate text-[14.5px] text-white">{e.lat !== null ? `Also online · ${linkProvider(e.virtualUrl)}` : `Online · ${linkProvider(e.virtualUrl)}`}</div>
                  {e.myStatus === 'going' || isHost ? <a href={e.virtualUrl} target="_blank" rel="noreferrer" className="block truncate text-[12.5px] text-[#14f195]">{e.virtualUrl}</a> : <div className="text-[12.5px] text-fog">Link shown after you register</div>}
                </div>
              </div>
            )}
            <div className="flex items-start gap-3">
              <span className="ce-ico"><Icon name="ticket" className="h-[18px] w-[18px]" /></span>
              <div className="text-[14.5px] text-white">
                {e.priceUsdc > 0 ? `${e.priceUsdc} USDC` : 'Free'}
                <span className="text-[12.5px] text-fog"> · {e.going} going{e.capacity !== null ? ` · ${Math.max(0, e.capacity - e.going)} spots left` : ''}{e.requireApproval ? ' · approval required' : ''}</span>
              </div>
            </div>
          </div>

          {/* register */}
          {!e.cancelled && !ended && (
            <div className="ce-card mt-5 p-4">
              {isHost ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-ic text-[14px] text-white"><Icon name="star" className="h-4 w-4" />You're hosting</span>
                  <span className="text-[12.5px] text-fog">{e.going} going{e.requireApproval ? ' · approve guests below' : ''}</span>
                </div>
              ) : e.myStatus ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-ic text-[14px] text-white"><Icon name={STATUS[e.myStatus]![0]} className="h-4 w-4" loop={e.myStatus !== 'going' && e.myStatus !== 'declined'} />{STATUS[e.myStatus]![1]}</span>
                  {e.myStatus !== 'declined' && !isHost && (
                    <button disabled={busy} onClick={() => go(false)} className="text-[12.5px] text-fog hover:text-white">
                      {e.myStatus === 'going' ? "Can't go" : 'Withdraw'}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="mb-3 text-[13px] text-fog">{e.requireApproval ? 'The host approves each guest.' : full ? 'This event is full. Join the waitlist.' : 'Welcome! Register to join.'}</div>
                  <button disabled={busy} onClick={() => go(true)} className="w-full rounded-2xl bg-white py-3 text-[15px] font-semibold text-black disabled:opacity-50">
                    {busy ? '…' : e.priceUsdc > 0 ? `Reserve · ${e.priceUsdc} USDC` : e.requireApproval ? 'Request to join' : full ? 'Join waitlist' : 'Register'}
                  </button>
                  {e.priceUsdc > 0 && <p className="mt-2 text-[11px] text-fog">USDC checkout in the app is coming next. For now your spot is reserved and the host collects payment.</p>}
                </>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <div className="relative">
              <button onClick={() => setCalOpen((v) => !v)} className="chip !border-white/25 !text-white" aria-expanded={calOpen}><Icon name="calendar" className="h-3.5 w-3.5" />Add to calendar</button>
              {calOpen && (
                <div className="ce-card absolute top-full left-0 z-10 mt-1.5 w-52 overflow-hidden p-1">
                  <a className="block rounded-xl px-3 py-2 text-[13px] text-white hover:bg-white/[.07]" href={googleCalUrl(e)} target="_blank" rel="noreferrer" onClick={() => setCalOpen(false)}>Google Calendar</a>
                  <a className="block rounded-xl px-3 py-2 text-[13px] text-white hover:bg-white/[.07]" href={ics} download={`${e.title.slice(0, 40)}.ics`} onClick={() => setCalOpen(false)}>Apple / Outlook (.ics)</a>
                </div>
              )}
            </div>
            {LIVE && e.myStatus === 'going' && !isHost && (
              <button
                className="chip !border-[#14f195]/50 !text-[#14f195]"
                onClick={async () => {
                  const r = await fetchMyTicket(e.id)
                  if (r.ok) useTicket.getState().open(r.data.ticket.code)
                  else toast('Your ticket is on its way. Try again in a moment.', 'ember')
                }}
              >
                <Icon name="ticket" className="h-3.5 w-3.5" />My ticket
              </button>
            )}
            <button onClick={share} className="chip"><Icon name="share" className="h-3.5 w-3.5" />Share</button>
            {(isHost || e.visibility === 'public' || (e.myStatus && e.myStatus !== 'declined')) && (
              <button className="chip" onClick={() => { ev.openDetail(null); useStore.getState().openCrew(e.id) }}><Icon name="bubble" className="h-3.5 w-3.5" />Event chat</button>
            )}
            {e.lat !== null && e.lng !== null && (
              <button className="chip" onClick={() => { useStore.getState().startNav([e.lng!, e.lat!], e.venue || e.title); ev.openDetail(null) }}><Icon name="compass" className="h-3.5 w-3.5" />Directions</button>
            )}
          </div>

          {e.description && <p className="mt-5 text-[14px] leading-relaxed whitespace-pre-wrap text-white/80">{e.description}</p>}

          {isHost && (
            <div className="mt-6">
              {!e.cancelled && !ended && (
                <button onClick={() => { ev.openDetail(null); ev.editEvent(e) }} className="mb-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-white/[.06] py-3 text-[14.5px] font-semibold text-white ring-1 ring-white/12 hover:bg-white/[.1]">
                  <Icon name="edit" className="h-[17px] w-[17px]" />Edit event · time, place, details
                </button>
              )}
              {LIVE && !e.cancelled && (
                <button onClick={() => setScan(true)} className="mb-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-[15px] font-semibold text-black">
                  <Icon name="scan" className="h-[18px] w-[18px]" />Check-in scanner
                </button>
              )}
              {scan && <CheckinScanner eventId={e.id} title={e.title} onClose={() => setScan(false)} />}
              {LIVE && !e.cancelled && !ended && (
                <div className="mb-5">
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setMail(mail === 'invite' ? null : 'invite')} aria-expanded={mail === 'invite'} className={`rounded-2xl px-3 py-3 text-[13.5px] font-semibold ring-1 transition ${mail === 'invite' ? 'bg-white text-black ring-white' : 'bg-white/[.05] text-white ring-white/12 hover:bg-white/[.09]'}`}>
                      <span className="inline-ic justify-center"><Icon name="mail" className="h-4 w-4" />Invite by email</span>
                    </button>
                    <button onClick={() => setMail(mail === 'ticket' ? null : 'ticket')} aria-expanded={mail === 'ticket'} className={`rounded-2xl px-3 py-3 text-[13.5px] font-semibold ring-1 transition ${mail === 'ticket' ? 'bg-[#14f195] text-black ring-[#14f195]' : 'bg-white/[.05] text-white ring-white/12 hover:bg-white/[.09]'}`}>
                      <span className="inline-ic justify-center"><Icon name="ticket" className="h-4 w-4" />Send a ticket</span>
                    </button>
                  </div>
                  {mail && (
                    <form
                      className="ce-card mt-2 space-y-2 p-3"
                      onSubmit={(x) => {
                        x.preventDefault()
                        sendMail()
                      }}
                    >
                      <p className="text-[12px] text-fog">
                        {mail === 'invite' ? 'They get an email with the event and a Register button.' : 'They are approved right away and get the ticket with its QR by email. No OPINION account needed.'}
                      </p>
                      <textarea value={mailTo} onChange={(x) => setMailTo(x.target.value)} rows={2} placeholder="name@email.com, friend@email.com" aria-label="Email addresses" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="input min-h-[60px] resize-y" />
                      {mail === 'ticket' && <input value={mailName} onChange={(x) => setMailName(x.target.value)} maxLength={40} placeholder="Name on the ticket (optional)" aria-label="Name on the ticket" className="input" />}
                      <button disabled={mailBusy || !mailTo.trim()} className={`w-full rounded-2xl py-2.5 text-[14px] font-semibold disabled:opacity-50 ${mail === 'ticket' ? 'bg-[#14f195] text-black' : 'bg-white text-black'}`}>
                        {mailBusy ? 'Sending…' : mail === 'ticket' ? 'Stamp & email ticket' : 'Send invite'}
                      </button>
                    </form>
                  )}
                </div>
              )}
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[13px] font-semibold text-white/85">Guests</span>
                {!e.cancelled && <button onClick={cancel} className="text-[12px] text-[#ff8a8a] hover:underline">Cancel event</button>}
              </div>
              {!LIVE ? (
                <p className="text-[12px] text-fog">Guest list appears here on the live app.</p>
              ) : !guests ? (
                <p className="text-[12px] text-fog">Loading…</p>
              ) : guests.length === 0 ? (
                <p className="text-[12px] text-fog">No guests yet. Share the link.</p>
              ) : (
                <ul className="ce-card divide-y divide-white/[.07]">
                  {guests.map((g) => (
                    <li key={g.accountId} className="flex items-center gap-2.5 px-3 py-2.5">
                      <Avatar id={g.avatar} handle={g.handle} size={24} />
                      <span className="min-w-0 flex-1 truncate text-[13.5px] text-white">@{g.handle}</span>
                      {g.status === 'pending' || g.status === 'waitlist' ? (
                        <>
                          <button onClick={() => decide(g, 'going')} className="chip !border-[#14f195]/50 !text-[#14f195]">Approve</button>
                          <button onClick={() => decide(g, 'declined')} className="chip">Decline</button>
                        </>
                      ) : (
                        <span className={`text-[12px] ${g.status === 'going' ? 'text-[#14f195]' : 'text-fog'}`}>{g.status}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
