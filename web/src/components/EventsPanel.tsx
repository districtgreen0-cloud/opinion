import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { cityData } from '../data/mock'
import { km, fmtKm, timeLabel, nf } from '../lib/format'
import { Avatar, Panel, SourceBadge, Icon } from './bits'
import { findLoaded, useEvents } from '../lib/userEvents'

export default function EventsPanel() {
  const city = useStore((s) => s.city)
  const pos = useStore((s) => s.pos)
  const plans = useStore((s) => s.plans)
  const selected = useStore((s) => s.selectedEventId)
  const [filter, setFilter] = useState<'all' | 'live' | 'upcoming'>('all')
  const s = useStore.getState
  const d = useMemo(() => cityData(city), [city])
  const [clng, clat] = city.center
  const list = d.events.filter((e) => filter === 'all' || e.status === filter)
  const liveN = d.events.filter((e) => e.status === 'live').length

  return (
    <Panel
      kicker={liveN ? `${city.name} · ${liveN} live now` : city.name}
      title="Events"
      onClose={() => s().setTab('explore')}
      right={
        <>
          <button onClick={() => useEvents.getState().setCalendarOpen(true)} className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0" aria-label="Open calendar" title="Calendar"><Icon name="calendar" className="h-4 w-4" /></button>
          <button onClick={() => useEvents.getState().setCreateOpen(true)} className="inline-ic rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-black"><Icon name="plus" className="h-3.5 w-3.5" />Create</button>
        </>
      }
    >
      <div className="mb-4 flex gap-2">
        {(['all', 'live', 'upcoming'] as const).map((f) => (
          <button key={f} className="chip capitalize" data-on={filter === f} onClick={() => setFilter(f)}>
            {f === 'live' && <span className="live-dot" />}
            {f === 'upcoming' && <span className="h-1.5 w-1.5 rounded-full bg-mint" />}
            {f}
          </button>
        ))}
      </div>
      {list.length === 0 && (
        <div className="rounded-[18px] border hairline bg-white/[.02] px-5 py-8 text-center">
          <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-white/[.06] text-white/70"><Icon name="calendar" className="h-5 w-5" /></span>
          <p className="text-[14px] font-medium text-white">
            {filter === 'live' ? 'Nothing live right now' : filter === 'upcoming' ? 'No upcoming events yet' : `No events in ${city.name} yet`}
          </p>
          <p className="mx-auto mt-1 max-w-[260px] text-[12.5px] leading-snug text-fog">
            {filter === 'all' ? 'Host the first one: pick a place, design the ticket, and guests get it by email.' : 'Check the other tabs, or host one yourself.'}
          </p>
          <button onClick={() => useEvents.getState().setCreateOpen(true)} className="inline-ic mt-4 rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-black"><Icon name="plus" className="h-3.5 w-3.5" />Create event</button>
        </div>
      )}
      <div className="space-y-3">
        {list.map((e) => {
          const friends = d.friends.filter((f) => f.goingTo === e.id)
          const dist = km(pos?.lat ?? clat, pos?.lng ?? clng, e.lat, e.lng)
          const plan = plans[e.id]
          return (
            <article
              key={e.id}
              className={`overflow-hidden rounded-[18px] border transition ${selected === e.id ? 'border-white/25' : 'hairline'} bg-white/[.02]`}
            >
              <button
                className="block w-full text-left"
                onClick={() => {
                  s().selectEvent(e.id)
                  s().flyTo(e.lng, e.lat, 16.6)
                }}
              >
                <div className="relative h-24" style={{ background: e.cover }}>
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent" />
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-semibold tracking-[0.18em] backdrop-blur">
                    {e.status === 'live' ? <><span className="live-dot" /> LIVE</> : <span className="text-mint">{timeLabel(e.startsAt).toUpperCase()}</span>}
                  </div>
                  {pos && <div className="absolute right-3 bottom-2 text-[11px] text-white/70">{fmtKm(dist)} away</div>}
                </div>
                <div className="px-4 pt-3">
                  <h3 className="font-display text-[17px] font-semibold leading-tight text-white">{e.title}</h3>
                  <p className="mt-0.5 text-[12px] text-fog">
                    {e.host} · {e.venue}
                    {e.attendees > 0 && (
                      <>
                        {' '}· <span className="num text-white/70">{nf(e.attendees)}</span> going
                      </>
                    )}
                    <SourceBadge source={e.source} />
                  </p>
                  {friends.length > 0 && (
                    <div className="mt-2 flex items-center gap-2">
                      <div className="flex -space-x-2">
                        {friends.slice(0, 4).map((f) => (
                          <Avatar key={f.id} id={f.avatar} handle={f.handle} size={22} ring="#000" />
                        ))}
                      </div>
                      <span className="text-[11px] text-white/70">
                        {friends.length} friend{friends.length > 1 ? 's' : ''} going
                      </span>
                    </div>
                  )}
                </div>
              </button>
              <div className="flex flex-wrap gap-2 p-4 pt-3">
                <button className="chip" data-on={plan === 'going'} onClick={() => { s().setPlan(e.id, plan === 'going' ? null : 'going'); if (plan !== 'going') s().toast('Your crew can see you\'re going', 'violet') }}>
                  {plan === 'going' && <Icon name="check" className="h-3.5 w-3.5" />}Going
                </button>
                <button className="chip" data-on={plan === 'interested'} onClick={() => s().setPlan(e.id, plan === 'interested' ? null : 'interested')}>
                  Interested
                </button>
                <button
                  className="chip"
                  onClick={() => {
                    s().joinCrew(e.id)
                    s().openCrew(e.id)
                  }}
                >
                  Join crew
                </button>
                {e.source === 'opinion' ? (
                  <button className="chip ml-auto !border-white/25 !text-white" onClick={() => { const u = findLoaded(e.id); if (u) useEvents.getState().openDetail(u) }}>
                    Register<Icon name="arrowRight" className="h-3.5 w-3.5" />
                  </button>
                ) : (
                <a className="chip ml-auto !border-white/25 !text-white" href={e.lumaUrl} target="_blank" rel="noreferrer">
                  {e.source === 'luma' ? 'Open on Luma' : e.source === 'eventbrite' ? 'Open on Eventbrite' : 'Get tickets'}<Icon name="external" className="h-3.5 w-3.5" />
                </a>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </Panel>
  )
}
