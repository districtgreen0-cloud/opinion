import { submitOpinion } from '../lib/auth'
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { cityData } from '../data/mock'
import { toCell, cellCenter, shortCell, H3_RES } from '../lib/h3'
import { deleteComment, postComment, hexSocket, LIVE, type PostResult } from '../lib/api'
import { createPortal } from 'react-dom'
import { locate } from '../hooks/useGeolocation'
import { ago, km, fmtKm, timeLabel } from '../lib/format'
import { kindOf, type Comment } from '../lib/types'
import { Avatar, HexPanel, Icon } from './bits'
import { findLoaded, useEvents } from '../lib/userEvents'
import JobCard from './JobCard'
import { Person } from './Profile'
import CameraCapture from './CameraCapture'
import { deleteMemory, limitsFor, reportMemory, saveMemory, useHexMemories, type Memory } from '../lib/memories'

type HexTab = 'topic' | 'note' | 'job' | 'memory' | 'event'
const TABS: { id: HexTab; label: string; empty: string }[] = [
  { id: 'topic', label: 'OPINION', empty: 'No OPINION yet. Leave the first one about this place.' },
  { id: 'note', label: 'Notes', empty: 'Silence. Leave the first note in this hex.' },
  { id: 'job', label: 'Jobs', empty: 'No jobs here. Post one, paid in USDC.' },
  { id: 'memory', label: 'Memories', empty: 'No memories here yet. Capture this place.' },
  { id: 'event', label: 'Events', empty: 'No events in this hex yet. Host one here.' },
]
const REWARD: Record<HexTab, [number, string]> = { topic: [15, 'OPINION posted'], note: [10, 'note dropped'], job: [10, 'job posted'], memory: [10, 'memory saved'], event: [0, ''] }

export default function HexSheet() {
  const cell = useStore((s) => s.selectedCell)!
  const city = useStore((s) => s.city)
  const all = useStore((s) => s.comments)
  const pos = useStore((s) => s.pos)
  const me = useStore((s) => s.me)
  const wallet = useStore((s) => s.wallet)
  const geo = useStore((s) => s.geoStatus)
  const place = useStore((s) => s.selectedPlace)
  const tab = useStore((s) => s.hexTab)
  const account = useStore((s) => s.account)
  const s = useStore.getState

  const [openTopic, setOpenTopic] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ text: '', title: '', price: '' })
  const memories = useHexMemories(cell)
  // events whose venue sits in this hex (OPINION-created, Luma / Eventbrite feeds, the city list)
  const hexEvents = useMemo(() => cityData(city).events.filter((e) => toCell(e.lat, e.lng) === cell).sort((a, b) => a.startsAt - b.startsAt), [city, cell])
  const [camera, setCamera] = useState(false)
  const [viewing, setViewing] = useState<Memory | null>(null)
  // demo: count across all your hexes (this browser) · live: the server enforces the daily cap
  // the 📷 cube asks for the camera straight away
  const cameraRequest = useStore((s) => s.cameraRequest)
  useEffect(() => {
    if (cameraRequest && Date.now() - cameraRequest < 3000 && here && tab === 'memory') setCamera(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraRequest])
  const navigateHere = () => {
    const st = s()
    const pt = st.pickPoint && toCell(st.pickPoint[1], st.pickPoint[0]) === cell ? st.pickPoint : ([clng, clat] as [number, number])
    st.startNav(pt, ev ? ev.venue : place ? place.name : 'Dropped pin')
  }
  const lim = LIVE ? limitsFor(me.handle, cell, memories) : limitsFor(me.handle, cell)

  const inHex = useMemo(() => all.filter((c) => c.cell === cell), [all, cell])
  const by = useMemo(() => {
    const topics = inHex.filter((c) => kindOf(c) === 'topic')
    const replies = inHex.filter((c) => kindOf(c) === 'reply')
    return {
      topic: topics,
      note: inHex.filter((c) => kindOf(c) === 'note'),
      job: inHex.filter((c) => kindOf(c) === 'job'),
      replies: (id: string) => replies.filter((r) => r.parentId === id).sort((a, b) => a.createdAt - b.createdAt),
      lastActive: (t: Comment) => Math.max(t.createdAt, ...replies.filter((r) => r.parentId === t.id).map((r) => r.createdAt)),
    }
  }, [inHex])
  const ev = useMemo(() => cityData(city).events.find((e) => toCell(e.lat, e.lng) === cell), [city, cell])
  const topic = openTopic ? by.topic.find((t) => t.id === openTopic) : undefined

  const myCell = pos ? toCell(pos.lat, pos.lng) : null
  const here = myCell === cell
  const [clng, clat] = cellCenter(cell)
  const dist = pos ? km(pos.lat, pos.lng, clat, clng) : null

  useEffect(() => hexSocket(cell, (c) => useStore.getState().addComment(c), (ids) => useStore.getState().removeComments(ids)), [cell])
  useEffect(() => {
    setErr(null)
    setOpenTopic(null)
  }, [cell, tab])

  const teleportHere = () => {
    s().setPos({ lat: clat, lng: clng, source: 'teleport' })
    s().toast('Teleported · demo mode', 'ember')
  }

  // A new account's first OPINION can go in any hex; every later post is location-gated.
  const firstPost = LIVE && !!account && !account.opinionAt && tab === 'topic' && !topic
  useEffect(() => {
    if (LIVE && account && !account.opinionAt) s().setHexTab('topic')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.opinionAt])

  const sendFirst = async () => {
    if (!account) return
    setBusy(true)
    setErr(null)
    const r = await submitOpinion(account, f.text.trim(), cell)
    setBusy(false)
    if (!r.ok) return setErr(r.error === 'rate_limited' ? 'Slow down: 5 posts per minute.' : 'Could not post. Try again.')
    if (r.comment) s().addComment(r.comment)
    setF({ text: '', title: '', price: '' })
    s().setAccount(r.account)
    s().award(...REWARD.topic)
    await s().loadDraw()
    if (s().draw.draw?.status === 'open') s().setDrawOpen(true)
  }

  const submit = async () => {
    if (firstPost) return sendFirst()
    if (!pos) return
    const text = f.text.trim().slice(0, 500)
    const title = f.title.trim().slice(0, 80)
    const price = Math.round(Number(f.price) * 100) / 100
    const base = { lat: pos.lat, lng: pos.lng, handle: me.handle, avatar: me.avatar, wallet: wallet?.address }
    let body: Parameters<typeof postComment>[1]
    if (topic) {
      if (!text) return
      body = { ...base, kind: 'reply', parentId: topic.id, text }
    } else if (tab === 'topic') {
      if (!title) return setErr('Give your OPINION a headline.')
      body = { ...base, kind: 'topic', title, text }
    } else if (tab === 'job') {
      if (!wallet) return setErr('Connect a wallet: the job is paid from it through escrow.')
      if (!title) return setErr('What is the job?')
      if (!(price >= 1 && price <= 100000)) return setErr('Set a price between 1 and 100,000 USDC.')
      body = { ...base, kind: 'job', title, text, priceUsdc: price }
    } else {
      if (!text) return
      body = { ...base, kind: 'note', text: text.slice(0, 280) }
    }
    setBusy(true)
    setErr(null)
    const r: PostResult = await postComment(cell, body)
    setBusy(false)
    if (!r.ok) {
      return setErr(
        r.reason === 'not_here' ? 'Server says you are not in this hex.'
        : r.reason === 'rate_limited' ? 'Slow down: 5 posts per minute.'
        : r.reason === 'wallet_required' ? 'Connect a wallet to post a job.'
        : r.reason === 'invalid' ? 'Check the fields and try again.'
        : 'Could not post. Try again.',
      )
    }
    s().addComment(r.comment) // dedups with the WebSocket echo by id
    if (s().draw.draw?.status === 'open' && !s().draw.me?.entered) setTimeout(() => s().loadDraw(), 800) // lottery entry lands async
    setF({ text: '', title: '', price: '' })
    const [pts, why] = topic ? [5, 'reply'] as const : REWARD[tab]
    s().award(pts, why)
    if (tab === 'job' && !topic) s().toast('Now fund the escrow to publish it', 'violet')
  }

  return (
    <HexPanel
      popKey={cell}
      kicker={`${place && !ev ? place.kind.replace(/_/g, ' ') + ' · ' : ''}Hex ${shortCell(cell)} · res ${H3_RES}`}
      title={ev ? ev.venue : place ? place.name : 'This hex'}
      onClose={() => s().selectCell(null)}
      right={
        <button onClick={navigateHere} className="btn-black flex h-8 items-center gap-1.5 !rounded-full !px-3 !py-0 text-[12px]" aria-label="Navigate here" title="Navigate here">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 11l18-8-8 18-2-8z" />
          </svg>
          {dist !== null ? fmtKm(dist) : 'Go'}
        </button>
      }
    >
      {ev && (
        <button onClick={() => s().setTab('events')} className="mb-3 flex w-full items-center gap-3 rounded-2xl border hairline p-2.5 text-left md:mb-4 md:p-3 hover:bg-white/[.03]">
          <div className="h-12 w-12 shrink-0 rounded-xl" style={{ background: ev.cover }} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] text-fog">
              {ev.status === 'live' ? <><span className="live-dot" /> LIVE NOW</> : <span className="text-mint">UPCOMING · {timeLabel(ev.startsAt)}</span>}
            </div>
            <div className="truncate text-[14px] font-medium text-white">{ev.title}</div>
          </div>
        </button>
      )}


      {/* sections per hex */}
      <div className="mb-3 grid grid-cols-5 md:mb-4 gap-0.5 rounded-2xl border hairline bg-white/[.02] p-1" role="tablist" aria-label="Hex sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => s().setHexTab(t.id)}
            className={`flex min-w-0 items-center justify-center gap-0.5 rounded-xl px-0.5 py-2 text-[10.5px] font-medium transition sm:gap-1 sm:text-[12px] ${tab === t.id ? 'bg-gradient-to-b from-white/[.14] to-white/[.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)]' : 'text-fog hover:text-white'}`}
          >
            {t.label}
            <span className="num text-[11px] text-white/40">{t.id === 'memory' ? memories.length : t.id === 'event' ? hexEvents.length : by[t.id].length}</span>
          </button>
        ))}
      </div>

      {/* ── lists */}
      {topic ? (
        <div>
          <button className="mb-3 text-[12px] text-fog hover:text-white" onClick={() => setOpenTopic(null)}>
            <span className="inline-ic"><Icon name="arrowLeft" className="h-3.5 w-3.5" />All OPINIONS</span>
          </button>
          <h3 className="font-display text-[18px] leading-tight font-semibold text-white">{topic.title}</h3>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-fog">
            <Person handle={topic.handle} avatar={topic.avatar} className="flex items-center gap-1.5"><Avatar id={topic.avatar} handle={topic.handle} size={14} /> <span className="text-white/80">{topic.handle}</span></Person> · {ago(topic.createdAt)}
          </div>
          {topic.text && <p className="mt-2 text-[14px] leading-snug text-white/85">{topic.text}</p>}
          <DeleteOwn c={topic} label="Delete this OPINION" after={() => setOpenTopic(null)} className="mt-2" />
          <ul className="mt-4 space-y-3 border-l border-white/10 pl-3">
            {by.replies(topic.id).map((c) => (
              <PostRow key={c.id} c={c} />
            ))}
            {by.replies(topic.id).length === 0 && <li className="text-[12px] text-fog">No replies yet.</li>}
          </ul>
        </div>
      ) : tab === 'topic' ? (
        <ul className="space-y-2">
          {by.topic.length === 0 && <Empty text={TABS[0].empty} />}
          {[...by.topic].sort((a, b) => by.lastActive(b) - by.lastActive(a)).map((t) => (
            <li key={t.id}>
              <button onClick={() => setOpenTopic(t.id)} className="w-full rounded-2xl border hairline bg-white/[.02] p-3 text-left transition hover:bg-white/[.05]">
                <div className="text-[14px] leading-snug font-medium text-white">{t.title}</div>
                {t.text && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-white/60">{t.text}</p>}
                <div className="mt-1.5 text-[11px] text-fog">
                  <Person handle={t.handle} avatar={t.avatar} className="text-white/70 hover:underline">{t.handle}</Person> · {by.replies(t.id).length} replies · active {ago(by.lastActive(t))}
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : tab === 'memory' ? (
        memories.length === 0 ? (
          <ul>
            <Empty text={TABS[3].empty} />
          </ul>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {memories.map((m) => (
              <button key={m.id} onClick={() => setViewing(m)} className="group relative aspect-square overflow-hidden rounded-xl bg-white/[.04] ring-1 ring-white/10" aria-label={`Memory by ${m.handle}, ${ago(m.createdAt)}`}>
                <img src={m.thumb} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
                <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pt-4 pb-1 text-left text-[9.5px] text-white/85">{m.handle}</span>
              </button>
            ))}
          </div>
        )
      ) : tab === 'event' ? (
        <ul className="space-y-2">
          {hexEvents.length === 0 && <Empty text={TABS[4].empty} />}
          {hexEvents.map((e) => (
            <li key={e.id}>
              <button
                onClick={() => {
                  const u = e.source === 'opinion' ? findLoaded(e.id) : null
                  if (u) return useEvents.getState().openDetail(u)
                  s().selectEvent(e.id)
                  s().setTab('events')
                }}
                className="flex w-full items-center gap-3 rounded-2xl border hairline bg-white/[.02] p-2.5 text-left transition hover:bg-white/[.05]"
              >
                <span className="h-11 w-11 shrink-0 rounded-xl" style={{ background: e.cover }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-white">{e.title}</span>
                  <span className="block truncate text-[11.5px] text-fog">
                    {e.status === 'live' ? '● Live now' : timeLabel(e.startsAt)} · {e.host}
                  </span>
                </span>
                <span className="inline-ic shrink-0 text-[12px] text-fog">{e.source === 'opinion' ? 'Open' : ''}<Icon name={e.source === 'opinion' ? 'arrowRight' : 'external'} className="h-3.5 w-3.5" draw={false} /></span>
              </button>
            </li>
          ))}
        </ul>
      ) : tab === 'note' ? (
        <ul className="space-y-3">
          {by.note.length === 0 && <Empty text={TABS[1].empty} />}
          {by.note.map((c) => (
            <PostRow key={c.id} c={c} />
          ))}
        </ul>
      ) : (
        <div className="space-y-2">
          {by.job.length === 0 && <Empty text={TABS[2].empty} />}
          {by.job.map((j) => (
            <div key={j.id}>
              <JobCard job={j} />
              <DeleteOwn c={j} label="Delete this job" className="mt-1 ml-1" />
            </div>
          ))}
        </div>
      )}

      <div className="h-3 shrink-0 md:h-4" aria-hidden />
      {/* ── composer (location-gated for every kind) — pinned to the bottom when the list is short */}
      <div className="hex-foot sticky bottom-0 -mx-4 mt-auto border-t hairline px-4 pt-3 md:-mx-5 md:px-5 md:pt-4">
        {tab === 'event' && !topic ? (
          <button
            onClick={() => {
              const [lng, lat] = cellCenter(cell)
              useEvents.getState().setCreateOpen(true, { lat, lng, name: ev ? ev.venue : place ? place.name : 'This hex' })
            }}
            className="w-full rounded-2xl bg-white py-3 text-[14px] font-semibold text-black transition hover:bg-white/90"
          >
            + Create event here
          </button>
        ) : here && tab === 'memory' && !topic ? (
          <button
            onClick={() => setCamera(true)}
            disabled={lim.hexTaken || !lim.left}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#9945ff] to-[#14f195] py-3 text-[14px] font-semibold text-black transition-[filter,opacity] hover:brightness-110 disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 8h3l2-2.5h6L17 8h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            {lim.hexTaken ? 'You saved a memory here' : !lim.left ? 'Back tomorrow' : 'Capture a memory'}
          </button>
        ) : here || firstPost ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
            className="space-y-2"
          >
            {(tab === 'topic' || tab === 'job') && !topic && !firstPost && (
              <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={80} placeholder={tab === 'topic' ? 'Your OPINION in one line' : 'Job title, e.g. Help carry DJ gear'} aria-label="Title" />
            )}
            <div className="flex gap-2">
              {tab === 'job' && !topic ? (
                <>
                  <input className="input" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} maxLength={500} placeholder="Details: when, how long" aria-label="Job details" />
                  <div className="relative w-[118px] shrink-0">
                    <input className="input pr-12" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="40" aria-label="Pay in USDC" />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[10px] tracking-widest text-fog">USDC</span>
                  </div>
                </>
              ) : (
                <input
                  className="input"
                  value={f.text}
                  onChange={(e) => setF({ ...f, text: e.target.value })}
                  maxLength={firstPost ? 280 : topic ? 500 : tab === 'topic' ? 500 : 280}
                  placeholder={firstPost ? 'Your OPINION about anything…' : topic ? 'Reply to this OPINION…' : tab === 'topic' ? 'Tell us why (optional)' : 'Leave a note in this hex…'}
                  aria-label={firstPost ? 'Your OPINION' : topic ? 'Reply' : tab === 'topic' ? 'OPINION text' : 'Comment'}
                />
              )}
              {!(tab === 'job' && !topic) && (
                <button className="btn-ember shrink-0" disabled={busy || (firstPost ? f.text.trim().length < 12 : tab === 'topic' && !topic ? !f.title.trim() : !f.text.trim())}>
                  {busy ? '…' : topic ? 'Reply' : tab === 'topic' ? 'Post' : 'Drop'}
                </button>
              )}
            </div>
            {tab === 'job' && !topic && (
              <button className="btn-ember w-full" disabled={busy || !f.title.trim() || !f.price}>
                {busy ? '…' : !wallet ? 'Connect a wallet to post a job' : f.price ? `Post job · ${f.price} USDC` : 'Post job'}
              </button>
            )}
          </form>
        ) : (
          <div className="flex items-center gap-2 rounded-2xl border border-dashed border-white/12 p-2.5 md:block md:p-4 md:text-center">
            <div className="min-w-0 flex-1">
              <div className="inline-ic text-[12.5px] font-medium text-white md:text-[14px]"><Icon name="lock" className="h-3.5 w-3.5" />You must be here to post.</div>
              <p className="mt-0.5 truncate text-[11px] text-fog md:mt-1 md:whitespace-normal md:text-[12px]">
                {pos ? `You're ${fmtKm(dist!)} away${pos.source === 'teleport' ? ' (teleported)' : ''}.` : 'Verify your location to post OPINIONS, notes and jobs here.'}
              </p>
            </div>
            <div className="flex shrink-0 gap-1.5 md:mt-3 md:justify-center md:gap-2">
              {!pos && geo !== 'denied' && geo !== 'unavailable' && (
                <button className="btn-ghost !px-2.5 !py-1.5 text-[12px] md:!px-4 md:!py-2 md:text-[13px]" onClick={() => locate()}>
                  {geo === 'asking' ? 'Locating…' : 'Verify'}
                </button>
              )}
              <button className="btn-ghost !px-2.5 !py-1.5 text-[12px] md:!px-4 md:!py-2 md:text-[13px]" onClick={teleportHere}>
                Teleport · demo
              </button>
            </div>
          </div>
        )}
        {err && <p className="mt-2 text-[12px] text-ember">{err}</p>}
        <p className="mt-1.5 mb-1 hidden text-[10px] text-white/25 md:block">
          {tab === 'event' ? 'Anyone can host. Public events show on the map and in the calendar.' : tab === 'memory' ? <span className="text-white/[.18]">1 per hex · 3 a day · camera only</span> : tab === 'job' ? 'Paid peer-to-peer in USDC through escrow. Anyone can take a funded job; you must be here to post one.' : 'Your hex is checked on-device and again on the server.'}
        </p>
      </div>

      {camera &&
        createPortal(
        <CameraCapture
          busy={busy}
          onClose={() => setCamera(false)}
          onSave={async (img) => {
            if (!pos) {
              setCamera(false)
              return setErr('Turn on location first, so the memory is pinned to where you stand.')
            }
            setBusy(true)
            const r = await saveMemory({ cell, lat: pos.lat, lng: pos.lng, handle: me.handle, avatar: me.avatar, ...img })
            setBusy(false)
            if (!r.ok) {
              setCamera(false)
              if (r.reason === 'sign_in') s().setAuthOpen(true)
              return setErr(
                r.reason === 'hex_limit' ? 'You already saved a memory in this hex.'
                : r.reason === 'daily_limit' ? 'That’s 3 memories today. Back tomorrow.'
                : r.reason === 'not_here' ? 'Server says you are not in this hex.'
                : r.reason === 'sign_in' ? 'Sign in to save memories.'
                : 'Could not save. Try again.',
              )
            }
            setCamera(false)
            s().award(...REWARD.memory)
          }}
        />,
          document.body,
        )}
      {viewing &&
        createPortal(
        <div className="fixed inset-0 z-[65] flex flex-col bg-black/90 p-3 backdrop-blur-md" onClick={() => setViewing(null)} role="dialog" aria-modal="true" aria-label="Memory">
          <div className="mx-auto flex w-full max-w-[720px] items-center justify-between py-2 text-[12px] text-white/80" onClick={(e) => e.stopPropagation()}>
            <Person handle={viewing.handle} avatar={viewing.avatar} className="flex items-center gap-2">
              <Avatar id={viewing.avatar} handle={viewing.handle} size={22} /> {viewing.handle}
            </Person>
            <span className="text-white/50">{ago(viewing.createdAt)}</span>
          </div>
          <img src={viewing.full} alt={`Memory by ${viewing.handle}`} className="mx-auto min-h-0 w-full max-w-[720px] flex-1 rounded-2xl object-contain" />
          <div className="mx-auto flex w-full max-w-[720px] justify-between py-3" onClick={(e) => e.stopPropagation()}>
            {(LIVE ? !!account && viewing.accountId === account.id : viewing.handle === me.handle) && (
              <button
                onClick={async () => {
                  if (!confirm('Delete this photo? This cannot be undone.')) return
                  const ok = await deleteMemory(viewing.id)
                  setViewing(null)
                  s().toast(ok ? 'Photo deleted' : 'Could not delete. Try again.', ok ? 'mint' : 'ember')
                }}
                className="text-[11.5px] text-[#ff8a8a] hover:text-white"
              >
                Delete my photo
              </button>
            )}
            <button
              onClick={async () => {
                await reportMemory(viewing.id)
                setViewing(null)
                s().toast('Reported · thanks, we’ll review it')
              }}
              className="text-[11.5px] text-white/40 hover:text-white"
            >
              Report
            </button>
            <button onClick={() => setViewing(null)} className="btn-black !rounded-xl !px-4 !py-1.5 text-[12.5px]">
              Close
            </button>
          </div>
        </div>,
          document.body,
        )}
    </HexPanel>
  )
}

function PostRow({ c }: { c: Comment }) {
  return (
    <li className="flex gap-3">
      <Person handle={c.handle} avatar={c.avatar} className="self-start">
        <Avatar id={c.avatar} handle={c.handle} size={28} />
      </Person>
      <div className="min-w-0">
        <div className="text-[12px] text-fog">
          <Person handle={c.handle} avatar={c.avatar} className="text-white/90 hover:underline">{c.handle}</Person> · {ago(c.createdAt)}
        </div>
        <p className="text-[14px] leading-snug text-white/90">{c.text}</p>
        <DeleteOwn c={c} />
      </div>
    </li>
  )
}

/** "Delete" under a post, shown only to its author. */
function DeleteOwn({ c, label = 'Delete', after, className = '' }: { c: Comment; label?: string; after?: () => void; className?: string }) {
  const account = useStore((s) => s.account)
  const me = useStore((s) => s.me.handle)
  const [busy, setBusy] = useState(false)
  // feed copies don't carry the author's account id: fall back to the handle (the server checks ownership for real)
  const mine = LIVE ? !!account && (c.accountId ? c.accountId === account.id : c.handle === account.handle) : c.handle === me
  if (!mine) return null
  return (
    <button
      disabled={busy}
      onClick={async (e) => {
        e.stopPropagation()
        if (!confirm('Delete this post? This cannot be undone.')) return
        setBusy(true)
        const r = await deleteComment(c.cell, c.id)
        setBusy(false)
        const st = useStore.getState()
        if (!r.ok) return st.toast(r.error === 'job_in_progress' ? 'This job has money in escrow, so it can’t be deleted yet.' : 'Could not delete. Try again.', 'ember')
        st.removeComments(r.ids)
        st.toast('Deleted', 'mint')
        after?.()
      }}
      className={`block text-[11px] text-[#ff8a8a]/80 hover:text-[#ff8a8a] ${className}`}
      aria-label={label}
    >
      {busy ? 'Deleting…' : label}
    </button>
  )
}

function Empty({ text }: { text: string }) {
  return <li className="list-none py-6 text-center text-[13px] text-fog">{text}</li>
}
