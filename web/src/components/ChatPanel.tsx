import { useEffect, useMemo, useRef, useState, Fragment } from 'react'
import { useStore } from '../store'
import { useZk, type Contact, type Room } from '../zkStore'
import { safetyNumber, shortFp } from '../lib/zk'
import { ago } from '../lib/format'
import { LIVE } from '../lib/api'
import { Avatar, Icon, Panel, chatMeta, clock, DaySep } from './bits'
import { emojiOnly } from './EmojiPicker'
import { Composer, PersonPill } from './Composer'
import { MAX_PEOPLE, joinRunning, startCall, useCall } from '../lib/call'
import { isMissedFor, parseRecord, recordLabel } from '../lib/callRecord'
import { enablePush, platform, testPush, usePush } from '../lib/push'
import { check, removals, snapOf, type Removal } from '../lib/receipt'
import { ProofReceiptSheet, RemovalCertificateSheet } from './ProofReceipt'

type View = { k: 'home' } | { k: 'room'; id: string } | { k: 'add' } | { k: 'new' } | { k: 'info'; id: string } | { k: 'contact'; fp: string }

/** ZK Chat: end-to-end encrypted DMs + private group rooms over a zero-knowledge relay. */
export default function ChatPanel() {
  const me = useStore((s) => s.me)
  const z = useZk()
  const s = useStore.getState
  const account = useStore((st) => st.account)
  const [view, setView] = useState<View>({ k: 'home' })
  const needSignIn = LIVE && !account

  useEffect(() => {
    if (needSignIn) return
    z.init(me.handle, me.avatar, account?.id).then(() => useZk.getState().sync())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id])

  // which room is on screen (drives unread counts)
  useEffect(() => {
    z.setActive(view.k === 'room' ? view.id : null)
    return () => useZk.getState().setActive(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.k === 'room' ? view.id : null])

  // profile card → Message: open that person's DM as soon as chat is ready
  useEffect(() => {
    if (!z.ready || !z.pending) return
    const handle = z.pending
    z.requestDm(null)
    ;(async () => {
      const c = await z.addByHandle(handle)
      if (!c) return s().toast(`${handle} hasn't opened chat yet, so there's no key to message them with`, 'ember')
      const id = await z.openDm(c.fp)
      if (useZk.getState().rooms.some((r) => r.id === id)) setView({ k: 'room', id })
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [z.ready, z.pending])

  // notification tap / deep link → open that room
  useEffect(() => {
    if (!z.ready || !z.openRoom) return
    const id = z.openRoom
    z.requestRoom(null)
    if (useZk.getState().rooms.some((r) => r.id === id)) setView({ k: 'room', id })
    else useZk.getState().sync().then(() => useZk.getState().rooms.some((r) => r.id === id) && setView({ k: 'room', id }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [z.ready, z.openRoom])

  if (needSignIn)
    return (
      <Panel kicker="End-to-end encrypted" title="ZK Chat" onClose={() => s().setTab('explore')}>
        <p className="py-6 text-center text-[13px] text-white/70">Sign in to chat. Your messages are encrypted on your device, and only the people you chat with can read them.</p>
        <button className="btn-ghost w-full text-[13px]" onClick={() => s().setAuthOpen(true)}>
          Sign in / Sign up
        </button>
      </Panel>
    )

  if (!z.ready || !z.me)
    return (
      <Panel kicker="End-to-end encrypted" title="ZK Chat" onClose={() => s().setTab('explore')}>
        <p className="py-8 text-center text-[13px] text-fog">Generating your encryption keys…</p>
      </Panel>
    )

  if (view.k === 'room') return <RoomView id={view.id} back={() => setView({ k: 'home' })} info={() => setView({ k: 'info', id: view.id })} />
  if (view.k === 'info') return <RoomInfo id={view.id} back={() => setView({ k: 'room', id: view.id })} />
  if (view.k === 'add') return <AddPerson back={() => setView({ k: 'home' })} openContact={(fp) => setView({ k: 'contact', fp })} />
  if (view.k === 'new') return <NewRoom back={() => setView({ k: 'home' })} created={(id) => setView({ k: 'room', id })} />
  if (view.k === 'contact')
    return (
      <ContactView
        fp={view.fp}
        back={() => setView({ k: 'add' })}
        chat={async () => {
          const id = await z.openDm(view.fp)
          if (useZk.getState().rooms.some((r) => r.id === id)) setView({ k: 'room', id })
        }}
      />
    )
  return <Home go={setView} />
}

function Home({ go }: { go: (v: View) => void }) {
  const z = useZk()
  const s = useStore.getState
  const [copied, setCopied] = useState(false)
  const rooms = useMemo(() => [...z.rooms].sort((a, b) => b.updatedAt - a.updatedAt), [z.rooms])
  const last = (r: Room) => {
    const l = z.envelopes[r.id]
    const e = l?.[l.length - 1]
    if (!e) return { text: r.kind === 'group' ? 'Room created' : 'Say hi', at: r.updatedAt }
    const t = z.plain[e.id]
    const rec = parseRecord(t)
    if (rec) return { text: `📞 ${recordLabel(rec, e.from === z.me?.fp)}`, at: e.ts }
    return { text: t === undefined ? 'Decrypting…' : t === null ? '🔒 Not readable (before you joined)' : t, at: e.ts }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(z.myInvite())
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      s().toast('Copy failed: long-press the code to copy', 'ember')
    }
  }

  return (
    <Panel kicker="End-to-end encrypted" title="ZK Chat" onClose={() => s().setTab('explore')}>
      <div className="mb-4 rounded-2xl border border-white/10 bg-white/[.03] p-4">
        <div className="flex items-center gap-3">
          <Avatar id={z.me!.avatar} handle={z.me!.handle} size={36} />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] text-white">{z.me!.handle}</div>
            <div className="font-mono text-[10.5px] tracking-wider text-[#14f195]">KEY {shortFp(z.me!.fp).toUpperCase()}</div>
          </div>
          <button className="btn-ghost shrink-0 !px-3 !py-2 text-[12px]" onClick={copy}>
            {copied ? 'Copied ✓' : 'Share invite'}
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-white/40">Your private key never leaves this device. The relay stores only ciphertext and your public key.</p>
      </div>

      {LIVE && <NotifyCard />}

      <div className="mb-4 grid grid-cols-2 gap-2">
        <button className="btn-ghost text-[13px]" onClick={() => go({ k: 'add' })}>
          ＋ Add person
        </button>
        <button className="btn-ghost text-[13px]" onClick={() => go({ k: 'new' })}>
          ＋ Private room
        </button>
      </div>

      {rooms.length === 0 && <p className="py-6 text-center text-[13px] text-fog">No chats yet. Add a person to start one.</p>}
      <ul className="divide-y divide-white/[.06]" aria-label="Chats">
        {rooms.map((r) => {
          const l = last(r)
          const other = r.kind === 'dm' ? z.contacts.find((c) => r.members.includes(c.fp)) : undefined
          return (
            <li key={r.id}>
              <button onClick={() => go({ k: 'room', id: r.id })} className="flex w-full items-center gap-3 rounded-2xl p-2.5 text-left hover:bg-white/[.04]">
                {other ? (
                  <Avatar id={other.avatar} handle={other.handle} size={40} />
                ) : (
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[15px]" style={{ background: 'linear-gradient(135deg,#9945ff,#14f195)' }}>
                    🔐
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-medium text-white">
                      {r.name}
                      {other?.verified && <span className="ml-1 text-[11px] text-[#14f195]">✓</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-fog">
                      {z.unread[r.id] ? <span className="num grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#14f195] px-1 text-[10px] font-bold text-black">{z.unread[r.id]}</span> : null}
                      {ago(l.at)}
                    </span>
                  </div>
                  <div className="truncate text-[12px] text-white/50">
                    {r.kind === 'group' && <span className="font-mono text-[10px] text-white/35">{r.members.length} · KEY v{r.epoch} · </span>}
                    {l.text}
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

function RoomView({ id, back, info }: { id: string; back: () => void; info: () => void }) {
  const z = useZk()
  const inCall = useCall((c) => c.phase !== 'idle')
  const running = useCall((c) => (c.phase === 'idle' ? c.live[id] : undefined))
  const room = z.rooms.find((r) => r.id === id)
  const envs = z.envelopes[id] ?? []
  const [text, setText] = useState('')
  const [rcpt, setRcpt] = useState<{ epoch: number; from: string } | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [envs.length])
  if (!room) return null
  const roomOk = check(snapOf(room)) // Proof Receipt check (verify/OpinionVerify/ZkChat/Receipt.lean)
  const nameOf = (fp: string) => (fp === z.me!.fp ? 'you' : (z.contacts.find((c) => c.fp === fp)?.handle ?? shortFp(fp)))
  const avOf = (fp: string) => (fp === z.me!.fp ? z.me!.avatar : (z.contacts.find((c) => c.fp === fp)?.avatar ?? 'av:6'))

  const other = room.kind === 'dm' ? z.contacts.find((c) => room.members.includes(c.fp)) : undefined
  const send = async () => {
    const body = text
    setText('')
    await z.send(id, body)
  }

  return (
    <Panel
      kicker={room.kind === 'group' ? `Private room · key v${room.epoch}` : 'Direct · encrypted'}
      title={
        other ? (
          <PersonPill avatar={other.avatar} handle={room.name} verified={other.verified} sub="tap for safety number" onClick={info} />
        ) : (
          <PersonPill handle={room.name} icon="shield" sub={`${room.members.length} members`} onClick={info} />
        )
      }
      onClose={back}
      right={
        <span className="flex items-center gap-1.5">
          {(other || room.members.length > 1) && (
            <CallMenu disabled={inCall} who={other ? other.handle : room.name} group={!other} onCall={(video) => startCall(id, video)} />
          )}
          <button onClick={info} className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0 text-fog" aria-label="Room info">
            <Icon name="info" className="h-4 w-4" />
          </button>
        </span>
      }
      top={
        <>
        {running && (
          <button onClick={() => joinRunning(id)} className="mb-2 flex w-full items-center gap-3 rounded-2xl border border-[#14f195]/40 bg-[#14f195]/10 px-3 py-2.5 text-left" aria-label="Join the call in this room">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#14f195] text-black"><Icon name={running.video ? 'video' : 'phone'} className="h-4 w-4" draw={false} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold text-white">{running.video ? 'Video' : 'Voice'} call in progress</span>
              <span className="block text-[11.5px] text-white/60">{running.n} {running.n === 1 ? 'person' : 'people'} · up to {MAX_PEOPLE}</span>
            </span>
            <span className="rounded-full bg-[#14f195] px-3 py-1.5 text-[12.5px] font-semibold text-black">Join</span>
          </button>
        )}
        <div className="cipher-bar flex items-center justify-between gap-3 rounded-2xl px-3 py-2">
          <span className="inline-ic min-w-0 font-mono text-[10.5px] tracking-wider text-[#14f195]">
            <Icon name="lock" className="h-3.5 w-3.5" loop={z.showCipher} />
            <span className="truncate">AES-256-GCM · ECDH P-256</span>
          </span>
          <label className="flex shrink-0 items-center gap-2 text-[11px] text-white/60">
            <span className="hidden sm:inline">Show ciphertext</span>
            <span className="sm:hidden">Cipher</span>
            <button role="switch" aria-checked={z.showCipher} aria-label="Show ciphertext" onClick={z.toggleCipher} className={`relative h-5 w-9 rounded-full border transition ${z.showCipher ? 'border-[#14f195]/60 bg-[#14f195]/25' : 'border-white/15 bg-white/[.04]'}`}>
              <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${z.showCipher ? 'left-4' : 'left-0.5'}`} />
            </button>
          </label>
        </div>
        </>
      }
      footer={<Composer value={text} onChange={setText} onSend={send} placeholder="Encrypted message…" maxLength={2000} />}
    >
      <ul className="space-y-1">
        {envs.length === 0 && (
          <li className="grid place-items-center gap-2 py-10 text-center text-[13px] text-fog">
            <Icon name="shield" className="h-8 w-8 text-white/40" strokeWidth={1.2} />
            No messages yet. Only members can read what you send.
          </li>
        )}
        {envs.map((e, i) => {
          const mine = e.from === z.me!.fp
          const t = z.plain[e.id]
          const { newDay, cont } = chatMeta(envs, i, (x) => x.ts, (x) => x.from)
          const rec = !z.showCipher ? parseRecord(t) : null
          if (rec) {
            const missed = isMissedFor(rec, mine)
            return (
              <Fragment key={e.id}>
                {newDay && <DaySep ts={e.ts} />}
                <li className="msg-in flex justify-center py-1.5">
                  <div className={`flex items-center gap-2.5 rounded-full border px-3 py-1.5 ${missed ? 'border-[#ff4d5e]/35 bg-[#ff4d5e]/10' : 'border-white/10 bg-white/[.05]'}`}>
                    <span className={`grid h-6 w-6 place-items-center rounded-full ${missed ? 'bg-[#ff4d5e] text-white' : 'bg-white/10 text-white/80'}`}>
                      <Icon name={rec.v ? 'video' : missed ? 'phoneOff' : 'phone'} className="h-3.5 w-3.5" draw={false} />
                    </span>
                    <span className="text-[12.5px] text-white/90">
                      {recordLabel(rec, mine)}
                      {!mine && room.kind === 'group' && <span className="text-white/50"> · {nameOf(e.from)}</span>}
                    </span>
                    <span className="text-[10.5px] text-white/40">{clock(e.ts)}</span>
                    {!inCall && (
                      <button onClick={() => startCall(id, rec.v)} className="ml-0.5 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-[#14f195] hover:bg-white/15" aria-label="Call back">
                        Call back
                      </button>
                    )}
                  </div>
                </li>
              </Fragment>
            )
          }
          return (
            <Fragment key={e.id}>
            {newDay && <DaySep ts={e.ts} />}
            <li className={`msg-in flex items-end gap-2 ${mine ? 'mine flex-row-reverse' : ''} ${cont ? '' : 'pt-1.5'}`}>
              {!mine && (cont ? <span className="w-[26px] shrink-0" /> : <Avatar id={avOf(e.from)} handle={nameOf(e.from)} size={26} />)}
              <div className={`max-w-[80%] rounded-[20px] px-3.5 py-2 ${mine ? `border border-white/15 bg-gradient-to-b from-white/[.13] to-white/[.04] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.14)] ${cont ? '' : 'rounded-br-md'}` : `border border-white/[.06] bg-white/[.05] text-white/90 ${cont ? '' : 'rounded-bl-md'}`}`}>
                {!mine && !cont && room.kind === 'group' && <div className="mb-0.5 text-[10.5px] font-medium text-white/60">{nameOf(e.from)}</div>}
                {z.showCipher ? (
                  <code className="block font-mono text-[10px] leading-snug break-all text-[#14f195]/80">
                    iv {e.iv}
                    <br />
                    ct {e.ct.slice(0, 96)}
                    {e.ct.length > 96 ? '…' : ''}
                  </code>
                ) : t === null ? (
                  <span className="text-[12px] text-white/40 italic">🔒 Sent before you had the key (v{e.epoch})</span>
                ) : (
                  <span className={t && emojiOnly(t) ? 'text-[34px] leading-tight' : 'text-[14px] leading-snug break-words'}>{t ?? '…'}</span>
                )}
                <div className={`mt-0.5 flex items-center justify-end gap-1 text-[9.5px] ${mine ? 'text-white/45' : 'text-white/35'}`}>
                  {t != null && !z.showCipher && (
                    <button
                      onClick={() => setRcpt({ epoch: e.epoch, from: e.from })}
                      className={`-my-1 grid h-5 w-5 place-items-center rounded-full hover:bg-white/10 ${roomOk ? 'text-[#14f195]/70 hover:text-[#14f195]' : 'text-[#ff8a95]'}`}
                      aria-label="Proof receipt: who can read this"
                      title="Proof receipt"
                    >
                      <Icon name="shield" className="h-3 w-3" strokeWidth={2} draw={false} />
                    </button>
                  )}
                  {clock(e.ts)}
                  {mine && <Icon name="check" className="h-3 w-3 text-[#14f195]/80" strokeWidth={2} draw={false} />}
                </div>
              </div>
            </li>
            </Fragment>
          )
        })}
      </ul>
      <div ref={end} />
      {rcpt && <ProofReceiptSheet room={room} epoch={rcpt.epoch} from={rcpt.from} onClose={() => setRcpt(null)} />}
    </Panel>
  )
}

function RoomInfo({ id, back }: { id: string; back: () => void }) {
  const z = useZk()
  const room = z.rooms.find((r) => r.id === id)
  const [pick, setPick] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const inRoomCall = useCall((c) => c.room === id && c.phase !== 'idle')
  if (!room) return null
  const isAdmin = room.admin === z.me!.fp
  const outside = z.contacts.filter((c) => !room.members.includes(c.fp) && (LIVE ? !c.demoPriv : true))
  const who = (fp: string): Pick<Contact, 'handle' | 'avatar'> & { verified?: boolean } =>
    fp === z.me!.fp ? { handle: `${z.me!.handle} (you)`, avatar: z.me!.avatar } : (z.contacts.find((c) => c.fp === fp) ?? { handle: shortFp(fp), avatar: 'av:6' })

  return (
    <Panel kicker={room.kind === 'group' ? `Private room · key v${room.epoch}` : 'Direct'} title={room.name} onClose={back}>
      <h3 className="sec-h !mt-0">Members</h3>
      <ul className="space-y-1">
        {room.members.map((fp) => {
          const m = who(fp)
          return (
            <li key={fp} className="flex items-center gap-3 rounded-xl p-2">
              <Avatar id={m.avatar} handle={m.handle} size={30} />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] text-white">
                  {m.handle} {m.verified && <span className="text-[11px] text-[#14f195]">✓ verified</span>}
                  {fp === room.admin && <span className="ml-1 font-mono text-[9.5px] text-white/40">ADMIN</span>}
                </div>
                <div className="font-mono text-[10px] text-white/35">{shortFp(fp).toUpperCase()}</div>
              </div>
              {isAdmin && room.kind === 'group' && fp !== room.admin && (
                <button className="btn-ghost !px-2.5 !py-1.5 text-[11px] !text-fog" onClick={() => z.removeMember(id, fp)}>
                  Remove
                </button>
              )}
            </li>
          )
        })}
      </ul>

      {isAdmin && room.kind === 'group' && (
        <>
          <h3 className="sec-h">Add people</h3>
          {outside.length > 4 && (
            <div className="relative mb-2">
              <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-fog"><Icon name="search" className="h-4 w-4" draw={false} /></span>
              <input className="input !pl-9" value={pick} onChange={(e) => setPick(e.target.value)} placeholder="Search your contacts" aria-label="Search contacts to add" autoCapitalize="none" />
            </div>
          )}
          {outside.length === 0 ? (
            <p className="text-[12px] text-fog">Everyone in your contacts is already here. Add more people from ZK Chat → Add person.</p>
          ) : (
            <ul className="space-y-1" aria-label="Contacts you can add">
              {outside
                .filter((c) => !pick.trim() || c.handle.toLowerCase().includes(pick.trim().toLowerCase()))
                .map((c) => (
                  <li key={c.fp} className="flex items-center gap-3 rounded-xl p-2">
                    <Avatar id={c.avatar} handle={c.handle} size={30} />
                    <span className="min-w-0 flex-1 truncate text-[13.5px] text-white">
                      {c.handle} {c.verified && <span className="text-[11px] text-[#14f195]">✓</span>}
                    </span>
                    <button
                      disabled={adding === c.fp || room.members.length >= 50}
                      onClick={async () => {
                        setAdding(c.fp)
                        await z.addMember(id, c.fp)
                        setAdding(null)
                      }}
                      className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-40"
                      aria-label={`Add ${c.handle}`}
                    >
                      {adding === c.fp ? 'Adding…' : 'Add'}
                    </button>
                  </li>
                ))}
            </ul>
          )}
          {inRoomCall && <p className="mt-2 text-[11px] text-fog">You're in a call here: use Add in the call to ring people in.</p>}
        </>
      )}

      {room.kind === 'group' && (
        <>
          <h3 className="sec-h">Key history</h3>
          <ul className="space-y-1.5 border-l border-white/10 pl-3">
            {room.log.map((l, i) => (
              <li key={i} className="text-[12px] text-white/60">
                <span className="font-mono text-[10px] text-white/30">{ago(l.at)} · </span>
                {l.text}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] leading-relaxed text-white/35">Adding or removing someone generates a new room key for the remaining members. New members can't read earlier messages, and removed members can't read new ones.</p>
          <RemovalList room={room} />
        </>
      )}
    </Panel>
  )
}

function AddPerson({ back, openContact }: { back: () => void; openContact: (fp: string) => void }) {
  const z = useZk()
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [handle, setHandle] = useState('')
  const [hErr, setHErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const links = useStore((st) => st.friendLinks)
  const friends = Object.entries(links).filter(([h, l]) => l.status === 'friends' && !z.contacts.some((c) => c.handle.toLowerCase() === h.toLowerCase()))
  const find = async (h: string) => {
    setHErr(null)
    setBusy(true)
    const c = await z.addByHandle(h)
    setBusy(false)
    if (!c) return setHErr(`No chat key found for ${h.startsWith('@') ? h : '@' + h}. They need to sign in and open the app once.`)
    setHandle('')
    openContact(c.fp)
  }
  return (
    <Panel kicker="Add to ZK Chat" title="Add person" onClose={back}>
      {LIVE && (
        <>
          <form
            className="mb-5 space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              find(handle)
            }}
          >
            <label className="text-[11px] tracking-[0.16em] text-fog uppercase" htmlFor="zk-handle">
              Find by handle
            </label>
            <div className="flex gap-2">
              <input id="zk-handle" className="input" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@theirhandle" autoCapitalize="none" autoCorrect="off" aria-label="Their handle" />
              <button className="btn-ghost shrink-0 text-[13px]" disabled={busy || handle.trim().length < 2}>
                {busy ? '…' : 'Find'}
              </button>
            </div>
            {hErr && <p className="text-[12px] text-ember">{hErr}</p>}
          </form>
          {friends.length > 0 && (
            <>
              <h3 className="sec-h !mt-0">Your friends</h3>
              <ul className="mb-5 space-y-1" aria-label="Friends to add">
                {friends.map(([h, l]) => (
                  <li key={h}>
                    <button onClick={() => find(h)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/[.04]">
                      <Avatar id={l.avatar} handle={h} size={32} />
                      <span className="flex-1 text-[13.5px] text-white">{h}</span>
                      <span className="text-[11.5px] text-[#14f195]">Add to chat</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault()
          setErr(null)
          const c = await z.addByInvite(code)
          if (!c) return setErr("That isn't a valid OPINION invite code (it starts with opn1.).")
          setCode('')
          openContact(c.fp)
        }}
      >
        <label className="text-[11px] tracking-[0.16em] text-fog uppercase" htmlFor="invite">
          Paste their invite code
        </label>
        <textarea id="invite" className="input min-h-[74px] font-mono text-[11px]" value={code} onChange={(e) => setCode(e.target.value)} placeholder="opn1.eyJoIjoiQG55eCIs…" />
        <button className="btn-ghost w-full text-[13px]" disabled={!code.trim()}>
          Add contact
        </button>
        {err && <p className="text-[12px] text-ember">{err}</p>}
      </form>

      <h3 className="sec-h">Contacts</h3>
      <ul className="space-y-1">
        {z.contacts.map((c) => (
          <li key={c.fp}>
            <button onClick={() => openContact(c.fp)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/[.04]">
              <Avatar id={c.avatar} handle={c.handle} size={32} />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] text-white">
                  {c.handle} {c.verified && <span className="text-[11px] text-[#14f195]">✓</span>}
                  {c.demoPriv && <span className="ml-1 font-mono text-[9.5px] text-white/30">DEMO PEER</span>}
                </div>
                <div className="font-mono text-[10px] text-white/35">{shortFp(c.fp).toUpperCase()}</div>
              </div>
              <Icon name="crews" className="h-4 w-4 text-fog" />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function ContactView({ fp, back, chat }: { fp: string; back: () => void; chat: () => void }) {
  const z = useZk()
  const c = z.contacts.find((x) => x.fp === fp)
  const [sn, setSn] = useState('')
  useEffect(() => {
    safetyNumber(z.me!.fp, fp).then(setSn)
  }, [fp, z.me])
  if (!c) return null
  return (
    <Panel kicker="Contact" title={c.handle} onClose={back}>
      <div className="flex items-center gap-3">
        <Avatar id={c.avatar} handle={c.handle} size={52} ring={c.verified ? '#14f195' : undefined} />
        <div className="font-mono text-[11px] leading-relaxed text-white/50">
          KEY {shortFp(c.fp).toUpperCase()}
          <br />
          {c.verified ? <span className="text-[#14f195]">VERIFIED</span> : 'NOT VERIFIED'}
        </div>
      </div>
      <h3 className="sec-h !mt-5">Safety number</h3>
      <div className="rounded-2xl border border-white/10 bg-white/[.03] p-4 font-mono text-[15px] leading-loose tracking-wider text-white">
        {sn || '…'}
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-white/45">Compare this with {c.handle} in person. If both screens match, nobody is intercepting your messages.</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="btn-ghost text-[13px]" onClick={() => z.verify(fp)}>
          {c.verified ? 'Unverify' : 'Mark verified'}
        </button>
        <button className="btn-ghost text-[13px]" onClick={chat}>
          Message
        </button>
      </div>
    </Panel>
  )
}

function NewRoom({ back, created }: { back: () => void; created: (id: string) => void }) {
  const z = useZk()
  const [name, setName] = useState('')
  const [sel, setSel] = useState<string[]>([])
  const toggle = (fp: string) => setSel((s) => (s.includes(fp) ? s.filter((x) => x !== fp) : [...s, fp]))
  return (
    <Panel kicker="New private room" title="Create room" onClose={back}>
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Room name, e.g. Demo Day team" aria-label="Room name" />
      <h3 className="sec-h !mt-5">Members · {sel.length}</h3>
      <ul className="space-y-1">
        {z.contacts.map((c) => (
          <li key={c.fp}>
            <button onClick={() => toggle(c.fp)} className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition ${sel.includes(c.fp) ? 'bg-white/[.07] ring-1 ring-white/15' : 'hover:bg-white/[.04]'}`} aria-pressed={sel.includes(c.fp)}>
              <Avatar id={c.avatar} handle={c.handle} size={30} />
              <span className="flex-1 text-[13.5px] text-white">{c.handle}</span>
              <span className={`grid h-5 w-5 place-items-center rounded-md border text-[11px] ${sel.includes(c.fp) ? 'border-[#14f195] bg-[#14f195] text-black' : 'border-white/20'}`}>{sel.includes(c.fp) ? '✓' : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <button
        className="btn-ghost mt-4 w-full text-[13px]"
        disabled={!sel.length}
        onClick={async () => {
          const id = await z.createGroup(name, sel)
          if (id) created(id)
        }}
      >
        Create encrypted room · {sel.length + 1} members
      </button>
      <p className="mt-2 text-[11px] leading-relaxed text-white/35">A fresh 256-bit room key is generated on this device and sent to each member locked with your 1:1 key with them.</p>
    </Panel>
  )
}

/** Calls and messages when the app is closed: turn on push (or, on iPhone, add to Home Screen first). */
function NotifyCard() {
  const st = usePush((p) => p.state)
  const [test, setTest] = useState<string | null>(null)
  if (st === 'unsupported') return null
  if (st === 'on') {
    const os = platform()
    const run = async () => {
      setTest('Sending…')
      const r = await testPush()
      if (!r) return setTest("Couldn't reach the server")
      if (!r.length) return setTest('No device registered yet. Reopen the app and try again.')
      setTest(r.map((x) => `${x.service}: ${typeof x.status === 'number' && x.status < 300 ? 'sent ✓' : `refused (${x.status})`}`).join(' · '))
    }
    return (
      <div className="mb-4 rounded-2xl border border-white/10 bg-white/[.03] p-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#14f195]/15 text-[#14f195]"><Icon name="bell" className="h-4 w-4" draw={false} /></span>
          <span className="flex-1 text-[12.5px] text-white/80">Notifications are on for this device</span>
          <button onClick={run} className="rounded-full border border-white/20 px-3 py-1 text-[11.5px] text-white">Send test</button>
        </div>
        {test && <p className="mt-2 text-[11.5px] text-white/70">{test}</p>}
        {os === 'android' && (
          <p className="mt-2 text-[11px] leading-snug text-white/50">
            Only a small icon by the clock? Open Android <b className="text-white/75">Settings → Apps → OPINION</b> (or Chrome) <b className="text-white/75">→ Notifications</b>, and turn on <b className="text-white/75">Pop on screen</b> and <b className="text-white/75">Sound</b>.
          </p>
        )}
        {os === 'ios' && (
          <p className="mt-2 text-[11px] leading-snug text-white/50">
            Nothing arriving? iPhone <b className="text-white/75">Settings → Notifications → OPINION</b>: allow notifications, <b className="text-white/75">Sounds</b> and <b className="text-white/75">Banners</b>, and check Focus / Do Not Disturb is off.
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="mb-4 flex items-start gap-3 rounded-2xl border border-[#14f195]/25 bg-[#14f195]/[.06] p-3.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#14f195]/15 text-[#14f195]"><Icon name="bell" className="h-[18px] w-[18px]" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-semibold text-white">Ring me when the app is closed</div>
        {st === 'ios-install' ? (
          <p className="mt-0.5 text-[11.5px] leading-snug text-white/60">
            On iPhone: tap <b className="text-white/85">Share</b> → <b className="text-white/85">Add to Home Screen</b>, open OPINION from your Home Screen, then turn this on. Safari tabs can't get calls.
          </p>
        ) : st === 'denied' ? (
          <p className="mt-0.5 text-[11.5px] leading-snug text-white/60">Notifications are blocked for OPINION. Allow them in your browser or phone settings, then come back.</p>
        ) : (
          <>
            <p className="mt-0.5 text-[11.5px] leading-snug text-white/60">Incoming calls, missed calls and new messages as notifications. Only who and where is sent — never what you wrote.</p>
            <button onClick={enablePush} disabled={st === 'working'} className="mt-2 rounded-full bg-[#14f195] px-3.5 py-1.5 text-[12.5px] font-semibold text-black disabled:opacity-50">
              {st === 'working' ? 'Turning on…' : 'Turn on notifications'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** One call button → Voice / Video (two separate buttons crowded the room name off phone screens). */
function CallMenu({ disabled, who, group, onCall }: { disabled: boolean; who: string; group: boolean; onCall: (video: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('pointerdown', down, true)
    addEventListener('keydown', key)
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key) }
  }, [open])
  const pick = (video: boolean) => { setOpen(false); onCall(video) }
  return (
    <span ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} disabled={disabled} className="glass-btn grid h-8 w-8 place-items-center !rounded-full !p-0 text-white/85 disabled:opacity-40" aria-label={group ? `Call ${who}` : `Call ${who}`} aria-haspopup="menu" aria-expanded={open} title="Call">
        <Icon name="phone" className="h-4 w-4" />
      </button>
      {open && (
        <span role="menu" className="glass-strong pop-solid absolute top-10 right-0 z-30 block w-44 animate-[toast_.3s_var(--ease-expo)] rounded-2xl p-1.5">
          <button role="menuitem" onClick={() => pick(false)} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-white hover:bg-white/[.07]" aria-label={group ? `Group voice call ${who}` : `Voice call ${who}`}>
            <Icon name="phone" className="h-4 w-4 text-white/70" draw={false} />{group ? 'Group voice call' : 'Voice call'}
          </button>
          <button role="menuitem" onClick={() => pick(true)} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-white hover:bg-white/[.07]" aria-label={group ? `Group video call ${who}` : `Video call ${who}`}>
            <Icon name="video" className="h-4 w-4 text-white/70" draw={false} />{group ? 'Group video call' : 'Video call'}
          </button>
        </span>
      )}
    </span>
  )
}

/** Removal certificates, read from the room's key record (not the relay's log). */
function RemovalList({ room }: { room: Room }) {
  const z = useZk()
  const [open, setOpen] = useState<Removal | null>(null)
  const list = removals(room)
  if (!list.length) return null
  const name = (fp: string) => z.contacts.find((c) => c.fp === fp)?.handle ?? shortFp(fp)
  return (
    <>
      <h3 className="sec-h">Removal certificates</h3>
      <ul className="space-y-1.5">
        {list.map((r) => (
          <li key={`${r.fp}:${r.epoch}`}>
            <button onClick={() => setOpen(r)} className="flex w-full items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[.04] px-3 py-2 text-left hover:bg-white/[.07]">
              <Icon name={r.ok ? 'shield' : 'warn'} className={`h-4 w-4 shrink-0 ${r.ok ? 'text-[#14f195]' : 'text-[#ff8a95]'}`} draw={false} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-white/85">
                {name(r.fp)} <span className="text-white/45">· can't read from v{r.epoch}{r.readmittedAt !== null ? ` to v${r.readmittedAt - 1}` : ''}</span>
              </span>
              <Icon name="arrowRight" className="h-3.5 w-3.5 text-white/40" draw={false} />
            </button>
          </li>
        ))}
      </ul>
      {open && <RemovalCertificateSheet cert={open} onClose={() => setOpen(null)} />}
    </>
  )
}
