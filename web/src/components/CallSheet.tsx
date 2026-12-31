import { useEffect, useMemo, useRef, useState } from 'react'
import { useZk } from '../zkStore'
import { safetyNumber, shortFp } from '../lib/zk'
import { MAX_PEOPLE, acceptCall, declineCall, flipCam, hangUp, ringPeople, setMini, toggleCam, toggleMute, useCall, wireCalls, type Peer } from '../lib/call'
import { Avatar, Icon } from './bits'
import { sealed } from '../lib/receipt'

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const STATUS: Record<Peer['status'], string> = { ringing: 'Ringing…', connecting: 'Connecting…', connected: '', left: 'Left', declined: 'Declined', busy: 'Busy', missed: 'No answer' }
const here = (p: Peer) => p.status === 'connected' || p.status === 'connecting' || p.status === 'ringing'

/** A <video>/<audio> bound to a MediaStream (srcObject can't be set through JSX). */
function Media({ stream, kind, muted, className, mirror }: { stream: MediaStream | null; kind: 'video' | 'audio'; muted?: boolean; className?: string; mirror?: boolean }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    if (stream) el.play().catch(() => {})
  }, [stream])
  return kind === 'video' ? (
    <video ref={ref} autoPlay playsInline muted={muted} className={className} style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
  ) : (
    <audio ref={ref} autoPlay playsInline />
  )
}

function Round({ onClick, label, icon, tone = 'glass', size = 'md', badge }: { onClick: () => void; label: string; icon: string; tone?: 'glass' | 'on' | 'red' | 'green'; size?: 'md' | 'lg'; badge?: number }) {
  const bg = tone === 'red' ? 'bg-[#ff4d5e] text-white' : tone === 'green' ? 'bg-[#14f195] text-black' : tone === 'on' ? 'bg-white text-black' : 'border border-white/15 bg-white/10 text-white backdrop-blur-md hover:bg-white/15'
  const dim = size === 'lg' ? 'h-16 w-16' : 'h-[52px] w-[52px]'
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button onClick={onClick} aria-label={label} title={label} className={`relative grid ${dim} place-items-center rounded-full shadow-lg transition active:scale-95 ${bg}`}>
        <Icon name={icon} className={size === 'lg' ? 'h-7 w-7' : 'h-[22px] w-[22px]'} strokeWidth={1.7} draw={false} />
        {!!badge && <span className="num absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-[#14f195] px-1 text-[10.5px] font-bold text-black">{badge}</span>}
      </button>
      <span className="text-[11px] text-white/70">{label}</span>
    </div>
  )
}

/** One person in a group call: their video, else their avatar with a status. */
function Tile({ name, avatar, stream, status, me, mirror, muted, camOff }: { name: string; avatar: string; stream: MediaStream | null; status: string; me?: boolean; mirror?: boolean; muted?: boolean; camOff?: boolean }) {
  const hasVideo = !!stream?.getVideoTracks().length && !camOff
  return (
    <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-white/10 bg-white/[.04] sm:aspect-video">
      {hasVideo ? (
        <Media stream={stream} kind="video" muted mirror={mirror} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 grid place-items-center">
          <div className={status === 'Ringing…' ? 'opacity-60' : ''}>
            <Avatar id={avatar} handle={name} size={64} />
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent px-2.5 pt-6 pb-2">
        <span className="truncate text-[12.5px] font-medium text-white">{me ? 'You' : name}</span>
        {muted && <Icon name="micOff" className="h-3.5 w-3.5 shrink-0 text-white/80" draw={false} />}
        {status && <span className="ml-auto shrink-0 text-[11px] text-white/60">{status}</span>}
      </div>
    </div>
  )
}

/** In a group call: ring room members who aren't in it; the room admin can also add contacts to the room and ring them. */
function AddPeople({ close }: { close: () => void }) {
  const c = useCall()
  const z = useZk()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const room = z.rooms.find((r) => r.id === c.room)
  if (!room || !z.me) return null
  const people = Object.values(c.peers).filter(here).length + 1
  const full = people >= MAX_PEOPLE
  const f = q.trim().toLowerCase()
  const match = (h: string) => !f || h.toLowerCase().includes(f)
  const contact = (fp: string) => z.contacts.find((x) => x.fp === fp)
  const members = room.members.filter((fp) => fp !== z.me!.fp && match(contact(fp)?.handle ?? ''))
  const isAdmin = room.kind === 'group' && room.admin === z.me.fp
  const outside = isAdmin ? z.contacts.filter((x) => !room.members.includes(x.fp) && !x.demoPriv && match(x.handle)) : []
  const label = (fp: string) => {
    const p = c.peers[fp]
    return p && here(p) ? (p.status === 'connected' ? 'In call' : STATUS[p.status]) : null
  }

  return (
    <div className="absolute inset-x-0 bottom-0 z-20 max-h-[72%] overflow-hidden rounded-t-[26px] border-t border-white/12 bg-[#101216]/95 backdrop-blur-xl" role="dialog" aria-label="Add people to the call">
      <div className="flex items-center gap-2 px-4 pt-4">
        <div className="flex-1">
          <div className="text-[15px] font-semibold text-white">Add people</div>
          <div className="text-[11.5px] text-fog">{people} of {MAX_PEOPLE} in this call</div>
        </div>
        <button onClick={close} className="grid h-8 w-8 place-items-center rounded-full bg-white/10 text-white" aria-label="Close add people"><Icon name="close" className="h-4 w-4" draw={false} /></button>
      </div>
      <div className="relative mx-4 mt-3">
        <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-fog"><Icon name="search" className="h-4 w-4" draw={false} /></span>
        <input className="input !pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" autoCapitalize="none" />
      </div>
      <div className="max-h-[48vh] overflow-y-auto px-2 pt-2 pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className="px-2 pt-1 pb-1 text-[11px] tracking-[0.14em] text-fog uppercase">In {room.name}</div>
        {members.map((fp) => {
          const st = label(fp)
          const ct = contact(fp)
          return (
            <div key={fp} className="flex items-center gap-3 rounded-xl px-2 py-2">
              <Avatar id={ct?.avatar ?? 'av:6'} handle={ct?.handle ?? shortFp(fp)} size={36} />
              <span className="min-w-0 flex-1 truncate text-[14px] text-white">{ct?.handle ?? shortFp(fp)}</span>
              {st ? (
                <span className="text-[12px] text-[#14f195]">{st}</span>
              ) : (
                <button disabled={full} onClick={() => ringPeople([fp])} className="rounded-full bg-[#14f195] px-3.5 py-1.5 text-[12.5px] font-semibold text-black disabled:opacity-40" aria-label={`Ring ${ct?.handle ?? 'member'}`}>
                  Ring
                </button>
              )}
            </div>
          )
        })}
        {!members.length && <p className="px-2 py-2 text-[12.5px] text-fog">Nobody matches.</p>}
        {isAdmin && outside.length > 0 && (
          <>
            <div className="px-2 pt-3 pb-1 text-[11px] tracking-[0.14em] text-fog uppercase">Your contacts</div>
            {outside.map((ct) => (
              <div key={ct.fp} className="flex items-center gap-3 rounded-xl px-2 py-2">
                <Avatar id={ct.avatar} handle={ct.handle} size={36} />
                <span className="min-w-0 flex-1 truncate text-[14px] text-white">{ct.handle}</span>
                <button
                  disabled={full || busy === ct.fp}
                  onClick={async () => {
                    setBusy(ct.fp)
                    await z.addMember(room.id, ct.fp) // joins the room (new key for everyone), then gets rung
                    setBusy(null)
                    if (useZk.getState().rooms.find((r) => r.id === room.id)?.members.includes(ct.fp)) ringPeople([ct.fp])
                  }}
                  className="rounded-full border border-white/25 px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-40"
                  aria-label={`Add ${ct.handle} and ring`}
                >
                  {busy === ct.fp ? 'Adding…' : 'Add & ring'}
                </button>
              </div>
            ))}
          </>
        )}
        {full && <p className="px-2 pt-2 text-[11.5px] text-fog">Calls hold up to {MAX_PEOPLE} people.</p>}
      </div>
    </div>
  )
}

/** Full-screen call UI (ringing, connecting, in call; 1:1 and group) + a minimised pill to keep using the app. */
export default function CallSheet() {
  const c = useCall()
  const me = useZk((s) => s.me)
  const contacts = useZk((s) => s.contacts)
  const room = useZk((s) => s.rooms.find((r) => r.id === c.room))
  const [now, setNow] = useState(() => Date.now())
  const [sn, setSn] = useState<string | null>(null)
  const [showSn, setShowSn] = useState(false)
  const [adding, setAdding] = useState(false)

  useEffect(() => wireCalls(), [])
  useEffect(() => {
    if (c.phase !== 'active') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [c.phase])
  const peers = useMemo(() => Object.values(c.peers), [c.peers])
  const solo = !c.group ? (peers[0]?.fp ?? c.host) : null // the other person in a 1:1 call
  useEffect(() => {
    if (me && solo) safetyNumber(me.fp, solo).then(setSn)
    else setSn(null)
  }, [me, solo])
  useEffect(() => {
    if (c.phase === 'idle') {
      setAdding(false)
      setShowSn(false)
    }
  }, [c.phase])

  if (c.phase === 'idle') return null
  const who = (fp: string | null) => contacts.find((x) => x.fp === fp)
  const audio = peers.filter((p) => p.stream).map((p) => <Media key={p.fp} stream={p.stream} kind="audio" />)
  const visible = peers.filter(here)
  const inCount = peers.filter((p) => p.status === 'connected').length + 1
  const title = c.group ? (room?.name ?? 'Group call') : (who(solo)?.handle ?? 'Unknown')
  const timer = fmt(now - (c.startedAt ?? now))
  // call seal: the people who can hear me are exactly my open connections (mesh), re-checked against the room on every change
  const hearing = peers.filter((p) => p.status === 'connected').map((p) => p.fp)
  const sealOk = !room || sealed({ members: room.members, peers: hearing })
  const status =
    c.phase === 'incoming'
      ? c.group
        ? `${who(c.host)?.handle ?? 'Someone'} is calling · group ${c.video ? 'video' : 'voice'} call`
        : `Incoming ${c.video ? 'video' : 'voice'} call`
      : c.phase === 'outgoing'
        ? 'Ringing…'
        : c.phase === 'connecting'
          ? 'Connecting…'
          : c.group
            ? `${inCount} in call · ${timer}`
            : timer

  if (c.mini)
    return (
      <div className="fixed top-[max(12px,env(safe-area-inset-top))] left-1/2 z-[85] flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-black/70 py-1.5 pr-1.5 pl-2 shadow-2xl backdrop-blur-xl" role="status">
        {audio}
        <button onClick={() => setMini(false)} className="flex items-center gap-2" aria-label="Open call">
          {c.group ? (
            <span className="grid h-[26px] w-[26px] place-items-center rounded-full" style={{ background: 'linear-gradient(135deg,#9945ff,#14f195)' }}><Icon name="users" className="h-3.5 w-3.5 text-white" draw={false} /></span>
          ) : (
            <Avatar id={who(solo)?.avatar ?? 'av:6'} handle={title} size={26} />
          )}
          <span className="max-w-[120px] truncate text-[13px] text-white">{title}</span>
          <span className="num text-[12px] text-[#14f195]">{c.phase === 'active' ? (c.group ? `${inCount} · ${timer}` : timer) : status}</span>
        </button>
        <button onClick={toggleMute} aria-label={c.muted ? 'Unmute' : 'Mute'} className={`grid h-8 w-8 place-items-center rounded-full ${c.muted ? 'bg-white text-black' : 'bg-white/10 text-white'}`}>
          <Icon name={c.muted ? 'micOff' : 'mic'} className="h-4 w-4" draw={false} />
        </button>
        <button onClick={hangUp} aria-label="End call" className="grid h-8 w-8 place-items-center rounded-full bg-[#ff4d5e] text-white">
          <Icon name="phoneOff" className="h-4 w-4" draw={false} />
        </button>
      </div>
    )

  const solePeer = !c.group ? peers[0] : undefined
  const remoteVideo = !c.group && !!solePeer?.stream?.getVideoTracks().length && c.video
  const localVideo = c.video && !!c.local?.getVideoTracks().length
  const showGrid = c.group && c.phase !== 'incoming'

  return (
    <div className="fixed inset-0 z-[85] flex flex-col overflow-hidden bg-[#07080b]" role="dialog" aria-modal aria-label={`Call with ${title}`}>
      {audio}
      {remoteVideo ? (
        <Media stream={solePeer!.stream} kind="video" muted className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_50%_38%,rgba(153,69,255,.28),transparent_70%),radial-gradient(50%_40%_at_50%_70%,rgba(20,241,149,.12),transparent_70%)]" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/70" />

      {/* top bar */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-[max(16px,env(safe-area-inset-top))]">
        {c.phase !== 'incoming' ? (
          <button onClick={() => setMini(true)} className="grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md" aria-label="Minimise call" title="Minimise">
            <Icon name="minimize" className="h-[18px] w-[18px]" draw={false} />
          </button>
        ) : (
          <span className="w-10" />
        )}
        <button
          onClick={() => setShowSn((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-full border bg-black/40 px-3 py-1.5 text-[11.5px] backdrop-blur-md ${sealOk ? 'border-[#14f195]/30 text-[#14f195]' : 'border-[#ff4d5e]/50 text-[#ff8a95]'}`}
          aria-expanded={showSn}
          aria-label={c.phase === 'active' ? `Call seal: ${hearing.length} can hear you. Show who` : 'End-to-end encrypted'}
        >
          <Icon name={sealOk ? 'lock' : 'shield'} className="h-3.5 w-3.5" draw={false} />
          {c.phase === 'active' ? (sealOk ? `Sealed · ${hearing.length} can hear you` : 'Seal broken · check who can hear') : 'End-to-end encrypted'}
        </button>
        <span className="w-10" />
      </div>
      {showSn && (
        <div className="relative z-10 mx-auto mt-3 w-[min(92vw,360px)] rounded-2xl border border-white/12 bg-black/70 p-3.5 backdrop-blur-xl" role="region" aria-label="Call seal">
          <div className="text-[10.5px] font-semibold tracking-[0.16em] text-white/50 uppercase">Who can hear you</div>
          {hearing.length ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {hearing.map((fp) => (
                <li key={fp} className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[.06] py-0.5 pr-2.5 pl-0.5">
                  <Avatar id={who(fp)?.avatar ?? 'av:6'} handle={who(fp)?.handle ?? shortFp(fp)} size={20} />
                  <span className="text-[12px] text-white/90">{who(fp)?.handle ?? shortFp(fp)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-[12px] text-white/60">Nobody yet. Only people you're connected to can hear you.</p>
          )}
          <p className={`mt-2.5 flex items-start gap-1.5 text-[11.5px] leading-snug ${sealOk ? 'text-[#14f195]' : 'text-[#ff8a95]'}`}>
            <Icon name={sealOk ? 'check' : 'shield'} className="mt-px h-3.5 w-3.5 shrink-0" draw={false} />
            {sealOk ? 'Checked on this phone: everyone who can hear you is in this room.' : "Someone who can hear you isn't in this room any more. Hang up to be safe."}
          </p>
          <p className="mt-1.5 text-[11px] leading-snug text-white/50">Anyone who leaves or is removed stops hearing you at once. Each person's audio travels on its own encrypted line, straight between devices.</p>
          {sn && (
            <div className="mt-3 border-t border-white/10 pt-2.5 text-center">
              <div className="font-mono text-[13px] leading-relaxed tracking-wider text-white">{sn}</div>
              <p className="mt-1 text-[11px] text-white/55">Same numbers on {title}'s screen = nobody is in the middle.</p>
            </div>
          )}
          <p className="mt-2.5 font-mono text-[9.5px] tracking-wide text-white/30">PROVEN IN LEAN · left_cannot_hear · removed_cannot_hear · connect_sealed</p>
        </div>
      )}

      {showGrid ? (
        // group: everyone as a tile
        <div className="relative z-10 flex min-h-0 flex-1 flex-col px-3 pt-3">
          <div className="mb-2 text-center">
            <div className="font-display truncate text-[19px] font-semibold text-white">{title}</div>
            <div className="num text-[12.5px] text-white/65">{status}</div>
          </div>
          <div className={`grid min-h-0 flex-1 content-start gap-2 overflow-y-auto pb-2 ${visible.length + 1 <= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
            <Tile name="You" avatar={me?.avatar ?? 'av:0'} stream={c.local} status="" me mirror={c.front} muted={c.muted} camOff={c.camOff} />
            {visible.map((p) => (
              <Tile key={p.fp} name={who(p.fp)?.handle ?? shortFp(p.fp)} avatar={who(p.fp)?.avatar ?? 'av:6'} stream={p.stream} status={STATUS[p.status]} />
            ))}
          </div>
        </div>
      ) : (
        // 1:1 (and group ringing): the person / room in the middle
        <div className={`relative z-10 flex flex-1 flex-col items-center ${remoteVideo ? 'justify-start pt-6' : 'justify-center'} text-center`}>
          {!remoteVideo && (
            <div className="relative mb-5">
              {(c.phase === 'incoming' || c.phase === 'outgoing') && (
                <>
                  <span className="call-ring absolute inset-0 rounded-full" />
                  <span className="call-ring absolute inset-0 rounded-full [animation-delay:.8s]" />
                </>
              )}
              {c.group ? (
                <div className="grid h-[112px] w-[112px] place-items-center rounded-full" style={{ background: 'linear-gradient(135deg,#9945ff,#14f195)' }}>
                  <Icon name="users" className="h-12 w-12 text-white" strokeWidth={1.3} draw={false} />
                </div>
              ) : (
                <Avatar id={who(solo)?.avatar ?? 'av:6'} handle={title} size={112} />
              )}
            </div>
          )}
          <div className={`font-display font-semibold text-white ${remoteVideo ? 'text-[20px] [text-shadow:0_1px_8px_rgba(0,0,0,.6)]' : 'text-[28px]'}`}>{title}</div>
          <div className="num mt-1 px-6 text-[14px] text-white/70 [text-shadow:0_1px_6px_rgba(0,0,0,.6)]">
            {status}
            {c.phase === 'active' && c.relayed && <span className="ml-2 text-[11px] text-white/45">· via relay</span>}
          </div>
          {c.group && c.phase === 'incoming' && visible.length > 0 && (
            <div className="mt-4 flex items-center gap-1.5">
              {visible.slice(0, 5).map((p) => (
                <Avatar key={p.fp} id={who(p.fp)?.avatar ?? 'av:6'} handle={who(p.fp)?.handle ?? ''} size={28} />
              ))}
              <span className="ml-1 text-[12px] text-white/60">already in</span>
            </div>
          )}
        </div>
      )}

      {/* my camera (1:1) */}
      {!c.group && localVideo && c.phase !== 'incoming' && (
        <div className="absolute right-4 bottom-[150px] z-10 h-[168px] w-[112px] overflow-hidden rounded-2xl border border-white/20 bg-black shadow-2xl sm:h-[200px] sm:w-[134px]">
          {c.camOff ? <div className="grid h-full w-full place-items-center text-white/50"><Icon name="videoOff" className="h-6 w-6" draw={false} /></div> : <Media stream={c.local} kind="video" muted mirror={c.front} className="h-full w-full object-cover" />}
        </div>
      )}

      {/* controls */}
      <div className="relative z-10 flex items-start justify-center gap-4 px-4 pt-4 pb-[max(28px,env(safe-area-inset-bottom))] sm:gap-6">
        {c.phase === 'incoming' ? (
          <>
            <Round onClick={declineCall} label="Decline" icon="phoneOff" tone="red" size="lg" />
            <Round onClick={acceptCall} label={c.group ? 'Join' : 'Accept'} icon={c.video ? 'video' : 'phone'} tone="green" size="lg" />
          </>
        ) : (
          <>
            <Round onClick={toggleMute} label={c.muted ? 'Unmute' : 'Mute'} icon={c.muted ? 'micOff' : 'mic'} tone={c.muted ? 'on' : 'glass'} />
            {localVideo && <Round onClick={toggleCam} label={c.camOff ? 'Camera on' : 'Camera off'} icon={c.camOff ? 'videoOff' : 'video'} tone={c.camOff ? 'on' : 'glass'} />}
            {localVideo && <Round onClick={flipCam} label="Flip" icon="flip" />}
            {c.group && <Round onClick={() => setAdding(true)} label="Add" icon="plus" badge={peers.filter((p) => p.status === 'ringing').length} />}
            <Round onClick={hangUp} label="End" icon="phoneOff" tone="red" />
          </>
        )}
      </div>
      {adding && c.group && <AddPeople close={() => setAdding(false)} />}
    </div>
  )
}
