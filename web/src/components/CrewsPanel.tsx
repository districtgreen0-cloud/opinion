import { useEffect, useMemo, useRef, useState, Fragment } from 'react'
import { useStore } from '../store'
import { cityData, HANDLES } from '../data/mock'
import { ago, uid } from '../lib/format'
import { Avatar, Icon, Panel, chatMeta, clock, DaySep } from './bits'
import { emojiOnly } from './EmojiPicker'
import { Composer } from './Composer'
import { Person } from './Profile'
import LiveCrew from './LiveCrew'
import { LIVE } from '../lib/api'
import { coverCss, crewUnread, isOpinionEventId, useEvents, useInbox } from '../lib/userEvents'

export default function CrewsPanel() {
  const city = useStore((s) => s.city)
  const crewId = useStore((s) => s.crewEventId)
  const joined = useStore((s) => s.joinedCrews)
  const crews = useStore((s) => s.crews)
  const me = useStore((s) => s.me)
  const s = useStore.getState
  const d = useMemo(() => cityData(city), [city])
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)

  // events you host / are registered for (incl. private ones and other cities) also get a crew
  const mine = useEvents((x) => x.mine)
  const inbox = useInbox()
  const inboxMsgs = inbox.messages
  const list = useMemo(() => {
    const known = new Set(d.events.map((e) => e.id))
    const extra = mine
      .filter((e) => !known.has(e.id) && !e.cancelled && e.endsAt > Date.now())
      .map((e) => ({ id: e.id, title: e.title, cover: coverCss(e), status: (Date.now() >= e.startsAt ? 'live' : 'upcoming') as 'live' | 'upcoming', attendees: e.going }))
    return [...extra, ...d.events.map((e) => ({ id: e.id, title: e.title, cover: e.cover, status: e.status, attendees: e.attendees }))]
  }, [d.events, mine])
  const active = list.find((e) => e.id === crewId)
  const msgs = useMemo(() => crews.filter((m) => m.eventId === crewId), [crews, crewId])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [msgs.length])

  if (!active)
    return (
      <Panel kicker="Event group chats" title="Crews" onClose={() => s().setTab('explore')}>
        <p className="mb-4 text-[13px] text-fog">Every event has a crew. See who's going, plan the night, wave to strangers.</p>
        {list.length === 0 && (
          <div className="rounded-[18px] border hairline bg-white/[.02] px-5 py-8 text-center">
            <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-white/[.06] text-white/70"><Icon name="users" className="h-5 w-5" /></span>
            <p className="text-[14px] font-medium text-white">No crews in {city.name} yet</p>
            <p className="mx-auto mt-1 max-w-[260px] text-[12.5px] leading-snug text-fog">A crew opens with every event. Find one to join, or host your own.</p>
            <button onClick={() => s().setTab('events')} className="inline-ic mt-4 rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-black">Browse events<Icon name="arrowRight" className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <div className="space-y-2">
          {list.map((e) => {
            const serverLast = inboxMsgs.find((m) => m.eventId === e.id)
            const localLast = [...crews].reverse().find((m) => m.eventId === e.id)
            const last = serverLast ?? localLast
            const isIn = joined.includes(e.id) || mine.some((x) => x.id === e.id)
            const unreadHere = crewUnread(inbox, e.id)
            return (
              <button key={e.id} onClick={() => s().openCrew(e.id)} className="flex w-full items-center gap-3 rounded-2xl border hairline p-3 text-left hover:bg-white/[.03]">
                <div className="relative h-11 w-11 shrink-0 rounded-xl" style={{ background: e.cover }}>
                  {e.status === 'live' && <span className="live-dot absolute -top-0.5 -right-0.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-medium text-white">{e.title}</span>
                    {last && <span className="shrink-0 text-[11px] text-fog">{ago(last.createdAt)}</span>}
                  </div>
                  <p className="truncate text-[12px] text-fog">{last ? `${last.handle}: ${last.text}` : 'No messages yet'}</p>
                </div>
                {unreadHere > 0 ? (
                  <span className="num grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-[#ff5a5a] px-1 text-[10px] font-bold text-white">{unreadHere}</span>
                ) : (
                  isIn && <span className="h-2 w-2 shrink-0 rounded-full bg-ember shadow-[0_0_8px_#ff5a1f]" />
                )}
              </button>
            )
          })}
        </div>
      </Panel>
    )

  if (LIVE && isOpinionEventId(active.id)) return <LiveCrew eventId={active.id} title={active.title} kicker={`Crew · ${active.attendees} going`} live={active.status === 'live'} />

  const members = HANDLES.slice(0, 10)
  const send = (body: string, wave = false) => {
    s().joinCrew(active.id)
    s().addCrewMessage({ id: uid(), eventId: active.id, handle: me.handle, avatar: me.avatar, text: body, createdAt: Date.now(), wave })
  }

  return (
    <Panel
      kicker={`Crew · ${active.attendees} going`}
      title={active.title}
      onClose={() => s().openCrew(null)}
      right={active.status === 'live' ? <span className="chip"><span className="live-dot" /> live</span> : undefined}
      footer={<Composer value={text} onChange={setText} onSend={() => { send(text.trim()); setText('') }} placeholder="Message the crew…" />}
    >
      <div className="scroll-thin -mx-5 mb-3 flex gap-3 overflow-x-auto border-b hairline px-5 pb-3">
        {members.map((h, i) => (
          <button
            key={h}
            className="flex w-14 shrink-0 flex-col items-center gap-1"
            onClick={() => {
              send(`👋 hey ${h}`, true)
              s().toast(`You waved at ${h}`, 'violet')
            }}
            title={`Wave at ${h}`}
          >
            <div className="relative">
              <Avatar id={`av:${i % 8}`} handle={h} size={40} />
              {i % 3 !== 2 && <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-black bg-mint" />}
            </div>
            <span className="w-full truncate text-center text-[10px] text-fog">{h}</span>
          </button>
        ))}
      </div>
      <p className="mb-3 text-[11px] text-white/30">Tap anyone to send a “Hey 👋”.</p>
      <ul className="space-y-1">
        {msgs.map((m, i) => {
          const mine = m.handle === me.handle
          const { newDay, cont } = chatMeta(msgs, i, (x) => x.createdAt, (x) => x.handle)
          return (
            <Fragment key={m.id}>
            {newDay && <DaySep ts={m.createdAt} />}
            <li className={`msg-in flex items-end gap-2.5 ${mine ? 'mine flex-row-reverse' : ''} ${cont ? '' : 'pt-1.5'}`}>
              {!mine && cont && <span className="w-[26px] shrink-0" />}
              {!mine && !cont && (
                <Person handle={m.handle} avatar={m.avatar} className="self-start">
                  <Avatar id={m.avatar} handle={m.handle} size={26} />
                </Person>
              )}
              <div className={`max-w-[78%] rounded-[20px] px-3.5 py-2 ${mine ? 'border border-white/15 text-white bg-gradient-to-b from-white/[.14] to-white/[.03] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,.18)]' : 'bg-white/[.05] text-white/90'} ${emojiOnly(m.text) ? 'text-[34px] leading-tight' : m.wave ? 'text-[16px]' : 'text-[13px]'}`}>
                {!mine && !cont && <div className="mb-0.5 text-[10px] text-fog">{m.handle} · {ago(m.createdAt)}</div>}
                {m.text}
                {mine && <div className="mt-0.5 text-right text-[9.5px] text-white/40">{clock(m.createdAt)}</div>}
              </div>
            </li>
            </Fragment>
          )
        })}
      </ul>
      <div ref={end} />
    </Panel>
  )
}
