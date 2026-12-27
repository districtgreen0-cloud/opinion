import { useEffect, useRef, useState, Fragment } from 'react'
import { useStore } from '../store'
import { ago } from '../lib/format'
import { fetchMembers, fetchMessages, findLoaded, postMessage, useEvents, type EventMsg, type Member } from '../lib/userEvents'
import { Avatar, Panel, chatMeta, clock, DaySep, Icon } from './bits'
import { markCrewSeen } from '../hooks/useEventInbox'
import { emojiOnly } from './EmojiPicker'
import { Composer } from './Composer'

const POLL_MS = 4000

/**
 * Crew chat for an event created in OPINION: stored on the server, so the host and every guest see the same
 * conversation. Polls for new messages while open; members = the host + everyone going.
 */
export default function LiveCrew({ eventId, title, kicker, live }: { eventId: string; title: string; kicker: string; live: boolean }) {
  const account = useStore((s) => s.account)
  const toast = useStore((s) => s.toast)
  const s = useStore.getState
  const [msgs, setMsgs] = useState<EventMsg[]>([])
  const [members, setMembers] = useState<{ host: Member; guests: Member[] } | null>(null)
  const [text, setText] = useState('')
  const [state, setState] = useState<'loading' | 'ok' | 'signin' | 'private' | 'error'>('loading')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const lastAt = useRef(0)

  useEffect(() => {
    let dead = false
    lastAt.current = 0
    setMsgs([])
    const pull = async () => {
      if (document.visibilityState === 'hidden') return
      const r = await fetchMessages(eventId, lastAt.current)
      if (dead) return
      if (!r.ok) return setState(r.status === 401 ? 'signin' : r.status === 403 ? 'private' : 'error')
      setState('ok')
      if (!r.data.messages.length) return
      lastAt.current = r.data.messages[r.data.messages.length - 1]!.createdAt
      setMsgs((l) => {
        const have = new Set(l.map((m) => m.id))
        return [...l, ...r.data.messages.filter((m) => !have.has(m.id))]
      })
    }
    pull()
    fetchMembers(eventId).then((r) => !dead && r.ok && setMembers(r.data))
    const id = setInterval(pull, POLL_MS)
    return () => {
      dead = true
      clearInterval(id)
    }
  }, [eventId, account?.id])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
    const newest = msgs[msgs.length - 1]?.createdAt
    markCrewSeen(eventId, newest ?? Date.now()) // reading the chat clears it from the Crews badge
  }, [msgs.length, eventId])

  const send = async (body: string) => {
    if (!body.trim() || busy) return
    setBusy(true)
    const r = await postMessage(eventId, body.trim())
    setBusy(false)
    if (!r.ok) return toast(r.error === 'rate_limited' ? 'Slow down a little' : r.error === 'sign_in_required' ? 'Sign in to chat' : "Couldn't send", 'ember')
    s().joinCrew(eventId)
    lastAt.current = Math.max(lastAt.current, r.data.message.createdAt)
    setMsgs((l) => [...l, r.data.message])
  }

  const people = members ? [{ ...members.host, host: true }, ...members.guests.filter((g) => g.accountId !== members.host.accountId).map((g) => ({ ...g, host: false }))] : []
  const u = findLoaded(eventId)

  return (
    <Panel
      kicker={kicker}
      title={title}
      onClose={() => s().openCrew(null)}
      right={
        <>
          {live && <span className="chip"><span className="live-dot" /> live</span>}
          {u && (
            <button onClick={() => useEvents.getState().openDetail(u)} className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0" aria-label="Event page" title="Event page"><Icon name="info" className="h-4 w-4" /></button>
          )}
        </>
      }
      footer={state !== 'signin' && state !== 'private' ? <Composer value={text} onChange={setText} onSend={() => { const body = text; setText(''); send(body) }} placeholder="Message the crew…" busy={busy} /> : undefined}
    >
      {people.length > 0 && (
        <div className="scroll-thin -mx-5 mb-3 flex gap-3 overflow-x-auto border-b hairline px-5 pb-3">
          {people.map((p) => (
            <button key={p.accountId} className="flex w-14 shrink-0 flex-col items-center gap-1" onClick={() => send(`👋 hey @${p.handle}`)} title={`Wave at @${p.handle}`} disabled={p.accountId === account?.id}>
              <div className="relative">
                <Avatar id={p.avatar} handle={p.handle} size={40} />
                {p.host && <span className="absolute -right-1 -bottom-1 rounded-full bg-white px-1 text-[8.5px] font-bold text-black">HOST</span>}
              </div>
              <span className="w-full truncate text-center text-[10px] text-fog">@{p.handle}</span>
            </button>
          ))}
        </div>
      )}
      {state === 'signin' ? (
        <div className="rounded-2xl border border-dashed border-white/12 p-4 text-center text-[13px] text-fog">
          Sign in to read and join this event chat.
          <button onClick={() => s().setAuthOpen(true)} className="btn-ghost mt-2 block w-full text-[13px]">Sign in</button>
        </div>
      ) : state === 'private' ? (
        <p className="rounded-2xl border border-dashed border-white/12 p-4 text-center text-[13px] text-fog">This is a private event. Register to join the chat.</p>
      ) : (
        <>
          {state === 'loading' && <p className="text-[12px] text-fog">Loading…</p>}
          {state === 'error' && <p className="text-[12px] text-ember">Chat is offline. Retrying…</p>}
          {state === 'ok' && msgs.length === 0 && <p className="py-3 text-center text-[12.5px] text-fog">No messages yet. Say hi to the crew 👋</p>}
          <ul className="space-y-1">
            {msgs.map((m, i) => {
              const mine = m.accountId === account?.id
              const host = members?.host.accountId === m.accountId
              const { newDay, cont } = chatMeta(msgs, i, (x) => x.createdAt, (x) => x.accountId)
              return (
                <Fragment key={m.id}>
                {newDay && <DaySep ts={m.createdAt} />}
                <li className={`msg-in flex items-end gap-2.5 ${mine ? 'mine flex-row-reverse' : ''} ${cont ? '' : 'pt-1.5'}`}>
                  {!mine && (cont ? <span className="w-[26px] shrink-0" /> : <Avatar id={m.avatar} handle={m.handle} size={26} />)}
                  <div className={`max-w-[78%] rounded-[20px] px-3.5 py-2 ${mine ? `border border-white/15 bg-gradient-to-b from-white/[.14] to-white/[.03] text-white ${cont ? '' : 'rounded-br-md'}` : `border border-white/[.06] bg-white/[.05] text-white/90 ${cont ? '' : 'rounded-bl-md'}`} ${emojiOnly(m.text) ? 'text-[34px] leading-tight' : 'text-[13.5px] leading-snug'}`}>
                    {!mine && !cont && (
                      <div className="mb-0.5 text-[10px] text-fog">
                        @{m.handle}
                        {host && <span className="ml-1 rounded bg-white/15 px-1 text-[8.5px] font-bold text-white">HOST</span>} · {ago(m.createdAt)}
                      </div>
                    )}
                    {m.text}
                    {mine && <div className="mt-0.5 text-right text-[9.5px] text-white/40">{clock(m.createdAt)}</div>}
                  </div>
                </li>
                </Fragment>
              )
            })}
          </ul>
        </>
      )}
      <div ref={end} />
    </Panel>
  )
}
