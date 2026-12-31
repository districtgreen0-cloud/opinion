import { create } from 'zustand'
import { onSignal, useZk, type Signal } from '../zkStore'
import { useStore } from '../store'
import { LIVE } from './api'

/**
 * Voice / video calls in ZK Chat — 1:1 (DMs) and group rooms (up to MAX_PEOPLE), one engine.
 *
 *  media      WebRTC mesh: every two people in a call have their own peer connection. Audio/video are DTLS-SRTP
 *             encrypted device to device.
 *  signaling  invite / join / hello / offer / answer / ICE / leave / alive travel as ZK Chat signals: AES-256-GCM
 *             with the room key, signed by the sender's identity, relayed live over the room socket, never stored.
 *             Targeted signals carry `to` (the room socket is shared by all members).
 *  why E2EE   the SDP (with each side's DTLS certificate fingerprint) only travels end-to-end encrypted and signed,
 *             so neither the relay nor a TURN server can slip in a man-in-the-middle; TURN only forwards SRTP.
 *  pairing    between any two people the one with the smaller fp makes the offer (no glare). Learning about someone
 *             (join / hello / alive) → offer if I'm smaller, else say hello so they offer.
 *  network    STUN always; Cloudflare TURN credentials from /api/zk/turn when configured.
 */

export const MAX_PEOPLE = 8 // mesh: each person uploads to everyone else, so keep groups small
export type Phase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active'
export type PeerStatus = 'ringing' | 'connecting' | 'connected' | 'left' | 'declined' | 'busy' | 'missed'
export type Peer = { fp: string; status: PeerStatus; stream: MediaStream | null; ringUntil?: number; ring?: string }
type CallState = {
  phase: Phase
  id: string | null
  room: string | null
  group: boolean
  host: string | null // who rang me (incoming)
  video: boolean
  muted: boolean
  camOff: boolean
  front: boolean
  mini: boolean
  startedAt: number | null
  local: MediaStream | null
  peers: Record<string, Peer>
  relayed: boolean
  /** calls running in rooms I'm not in (for the "Join call" bar): room → info */
  live: Record<string, { id: string; n: number; video: boolean; at: number }>
}
const blank = { phase: 'idle' as Phase, id: null, room: null, group: false, host: null, video: false, muted: false, camOff: false, front: true, mini: false, startedAt: null, local: null, peers: {}, relayed: false }
export const useCall = create<CallState>(() => ({ ...blank, live: {} }))
const set = (p: Partial<CallState>) => useCall.setState(p)
const get = () => useCall.getState()

const RAW = import.meta.env.VITE_API_URL as string | undefined
const BASE = (RAW ?? '').replace(/\/$/, '')
const RING_MS = 45_000
const toast = (m: string, tone?: 'violet' | 'ember' | 'mint') => useStore.getState().toast(m, tone)
export const nameOf = (fp: string | null) => useZk.getState().contacts.find((c) => c.fp === fp)?.handle ?? 'Someone'
const me = () => useZk.getState().me?.fp ?? ''
const rid = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')
const inCall = () => get().phase === 'outgoing' || get().phase === 'connecting' || get().phase === 'active'

// ── session
const pcs = new Map<string, RTCPeerConnection>()
const pendingIce = new Map<string, RTCIceCandidateInit[]>()
const dropTimers = new Map<string, ReturnType<typeof setTimeout>>()
let ringTimer: ReturnType<typeof setInterval> | null = null
let aliveTimer: ReturnType<typeof setInterval> | null = null
let incomingTimeout: ReturnType<typeof setTimeout> | null = null
let ice: Promise<RTCIceServer[]> | null = null
let seen = new Set<string>() // rings (`callId:ringId`) I declined / answered / ignored
let myRing: string | null = null // the ring that rang me
let joinedAt = 0
let starter = false // I started this call → I post its history entry when it ends
let invited = false
let connectedOnce = false
let ringTick = 0

const send = (data: Record<string, unknown>, room = get().room, id = get().id) =>
  room && id ? useZk.getState().sendSignal(room, { ...data, id }) : Promise.resolve(false)
const setPeer = (fp: string, p: Partial<Peer>) => {
  const cur = get().peers[fp] ?? { fp, status: 'connecting' as PeerStatus, stream: null }
  set({ peers: { ...get().peers, [fp]: { ...cur, ...p } } })
}

async function iceServers(): Promise<RTCIceServer[]> {
  ice ??= (async () => {
    try {
      const r = await fetch(`${BASE}/api/zk/turn`, { credentials: 'include' })
      const j = (await r.json()) as { iceServers?: RTCIceServer[] }
      if (r.ok && j.iceServers?.length) return j.iceServers
    } catch {
      /* offline */
    }
    return [{ urls: 'stun:stun.cloudflare.com:3478' }]
  })()
  return ice
}

async function media(video: boolean, front = true): Promise<MediaStream> {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio, video: video ? { facingMode: front ? 'user' : 'environment', width: { ideal: 960 }, height: { ideal: 540 } } : false })
  } catch (e) {
    if (video) return navigator.mediaDevices.getUserMedia({ audio, video: false }) // no camera → join with voice
    throw e
  }
}

function closePeer(fp: string) {
  try {
    pcs.get(fp)?.close()
  } catch {
    /* closed */
  }
  pcs.delete(fp)
  pendingIce.delete(fp)
  const t = dropTimers.get(fp)
  if (t) clearTimeout(t)
  dropTimers.delete(fp)
}

/** One encrypted history entry in the chat for the call I started (missed / declined / busy / duration). */
function postRecord() {
  const st = get()
  if (!starter || !invited || !st.room) return
  const ps = Object.values(st.peers)
  let k: 'missed' | 'declined' | 'busy' | 'ended' = 'missed'
  if (connectedOnce) k = 'ended'
  else if (!st.group && ps[0]?.status === 'declined') k = 'declined'
  else if (!st.group && ps[0]?.status === 'busy') k = 'busy'
  const d = connectedOnce && st.startedAt ? Math.max(1, Math.round((Date.now() - st.startedAt) / 1000)) : undefined
  useZk.getState().sendRecord(st.room, { k, v: st.video, ...(d ? { d } : {}), ...(st.group ? { g: true } : {}) })
  // people whose phones are still ringing from a push: replace it ("missed" comes with the record; others just stop)
  const unanswered = ps.filter((p) => p.status === 'ringing' || p.status === 'missed').map((p) => p.fp)
  if (k === 'ended' && unanswered.length) useZk.getState().pushNotify(st.room, { kind: 'end', to: unanswered, call: st.id ?? '' })
}

function cleanup(reason?: string) {
  postRecord()
  starter = invited = connectedOnce = false
  if (myRing) seen.add(myRing)
  myRing = null
  if (ringTimer) clearInterval(ringTimer)
  if (aliveTimer) clearInterval(aliveTimer)
  if (incomingTimeout) clearTimeout(incomingTimeout)
  ringTimer = aliveTimer = incomingTimeout = null
  tone.stop()
  for (const fp of [...pcs.keys()]) closePeer(fp)
  get().local?.getTracks().forEach((t) => t.stop())
  ice = null
  useCall.setState({ ...blank, live: get().live })
  if (reason) toast(reason)
}

/** After someone leaves / declines: end the call if nobody is left (or coming). */
function checkEmpty() {
  if (!inCall()) return
  if (get().phase === 'connecting' && Date.now() - joinedAt < 15_000) return // just joined: people are still connecting to me
  const ps = Object.values(get().peers)
  const someone = ps.some((p) => p.status === 'connected' || p.status === 'connecting' || p.status === 'ringing')
  if (someone) return
  const was = get().phase === 'active'
  if (!get().group) {
    const p = ps[0]
    return cleanup(p?.status === 'declined' ? `${nameOf(p.fp)} declined` : p?.status === 'busy' ? `${nameOf(p.fp)} is on another call` : p?.status === 'missed' ? `${nameOf(p.fp)} didn't answer` : 'Call ended')
  }
  cleanup(was ? 'Everyone left the call' : 'Nobody answered')
}

function updatePhase() {
  const ps = Object.values(get().peers)
  if (ps.some((p) => p.status === 'connected')) {
    connectedOnce = true
    if (get().phase !== 'active') {
      tone.stop()
      set({ phase: 'active', startedAt: get().startedAt ?? Date.now() })
    }
  }
}

async function makePeer(fp: string): Promise<RTCPeerConnection> {
  closePeer(fp)
  const p = new RTCPeerConnection({ iceServers: await iceServers() })
  pcs.set(fp, p)
  const local = get().local
  local?.getTracks().forEach((t) => p.addTrack(t, local))
  const stream = new MediaStream()
  setPeer(fp, { status: 'connecting', stream })
  p.ontrack = (e) => {
    const tracks = e.streams[0]?.getTracks() ?? [e.track]
    for (const t of tracks) if (!stream.getTracks().includes(t)) stream.addTrack(t)
    setPeer(fp, { stream: new MediaStream(stream.getTracks()) })
  }
  p.onicecandidate = (e) => e.candidate && send({ t: 'ice', to: fp, c: e.candidate.toJSON() })
  p.onconnectionstatechange = async () => {
    if (pcs.get(fp) !== p) return
    const st = p.connectionState
    if (st === 'connected') {
      const t = dropTimers.get(fp)
      if (t) clearTimeout(t)
      dropTimers.delete(fp)
      setPeer(fp, { status: 'connected' })
      updatePhase()
      try {
        const stats = await p.getStats()
        let pairId = ''
        stats.forEach((r) => r.type === 'transport' && r.selectedCandidatePairId && (pairId = r.selectedCandidatePairId))
        const pair = pairId ? stats.get(pairId) : null
        if (pair && stats.get(pair.localCandidateId)?.candidateType === 'relay') set({ relayed: true })
      } catch {
        /* stats unsupported */
      }
    } else if (st === 'disconnected') {
      if (!dropTimers.has(fp))
        dropTimers.set(
          fp,
          setTimeout(() => {
            closePeer(fp)
            setPeer(fp, { status: 'left', stream: null })
            if (get().group) toast(`${nameOf(fp)} lost connection`)
            checkEmpty()
          }, 10_000),
        )
    } else if (st === 'failed') {
      if (me() < fp) {
        try {
          const offer = await p.createOffer({ iceRestart: true }) // one restart (network change) before giving up
          await p.setLocalDescription(offer)
          send({ t: 'offer', to: fp, sdp: offer.sdp })
          return
        } catch {
          /* fall through */
        }
      }
      closePeer(fp)
      setPeer(fp, { status: 'left', stream: null })
      toast(`Couldn't connect to ${nameOf(fp)}`, 'ember')
      checkEmpty()
    }
  }
  return p
}

/** I've learned `fp` is in this call: connect (smaller fp offers, the other says hello). */
async function meet(fp: string) {
  if (fp === me() || pcs.has(fp) || !inCall()) return
  const people = Object.values(get().peers).filter((p) => p.status === 'connected' || p.status === 'connecting').length + 1
  if (people >= MAX_PEOPLE) return
  if (me() < fp) {
    const p = await makePeer(fp)
    const offer = await p.createOffer()
    await p.setLocalDescription(offer)
    send({ t: 'offer', to: fp, sdp: offer.sdp })
  } else {
    setPeer(fp, { status: 'connecting' })
    send({ t: 'hello', to: fp })
  }
}

async function addIce(fp: string, c: RTCIceCandidateInit) {
  const p = pcs.get(fp)
  if (!p || !p.remoteDescription) {
    pendingIce.set(fp, [...(pendingIce.get(fp) ?? []), c])
    return
  }
  try {
    await p.addIceCandidate(c)
  } catch {
    /* stale */
  }
}
async function flushIce(fp: string) {
  const l = pendingIce.get(fp) ?? []
  pendingIce.delete(fp)
  for (const c of l) await addIce(fp, c)
}

/** While in a call: re-ring people who haven't answered; mark them missed when their ring runs out. */
function startTimers() {
  if (ringTimer) clearInterval(ringTimer)
  ringTimer = setInterval(() => {
    const now = Date.now()
    const ringing = Object.values(get().peers).filter((p) => p.status === 'ringing')
    for (const p of ringing) if ((p.ringUntil ?? 0) <= now) setPeer(p.fp, { status: 'missed' })
    const due = ringing.filter((p) => (p.ringUntil ?? 0) > now)
    // one invite per ring (people rung together share it)
    const byRing = new Map<string, string[]>()
    for (const p of due) byRing.set(p.ring ?? '', [...(byRing.get(p.ring ?? '') ?? []), p.fp])
    for (const [r, to] of byRing) send({ t: 'invite', video: get().video, group: get().group, to, r })
    // phones with the app closed: a fresh push every 6 s re-alerts (sound + vibration) → it keeps ringing
    if (due.length && ++ringTick % 2 === 0 && get().room && get().id) useZk.getState().pushNotify(get().room!, { kind: 'call', video: get().video, to: due.map((p) => p.fp), call: get().id! })
    if (!due.length) {
      if (get().phase !== 'outgoing' || ringing.length) tone.stop()
      checkEmpty()
    }
  }, 3000)
  if (aliveTimer) clearInterval(aliveTimer)
  const alive = () => {
    const n = Object.values(get().peers).filter((p) => p.status === 'connected').length + 1
    send({ t: 'alive', n, video: get().video, group: get().group })
  }
  aliveTimer = setInterval(alive, 8000)
}

// ── public actions
/** Start a call in a room: rings everyone else in it (DM → the other person). */
export async function startCall(room: string, video: boolean) {
  if (!LIVE) return toast('Calls work in the live app, with real people on the other end', 'violet')
  if (get().phase !== 'idle') return toast('You are already in a call', 'ember')
  if (!navigator.mediaDevices?.getUserMedia || !('RTCPeerConnection' in window)) return toast("This browser can't make calls", 'ember')
  const r = useZk.getState().rooms.find((x) => x.id === room)
  if (!r) return
  const others = r.members.filter((fp) => fp !== me())
  if (!others.length) return toast('Add someone to this room first')
  const id = rid()
  const group = r.kind === 'group'
  const ringUntil = Date.now() + RING_MS
  const ring = rid()
  starter = true
  invited = connectedOnce = false
  set({ ...blank, phase: 'outgoing', id, room, group, video, peers: Object.fromEntries(others.slice(0, MAX_PEOPLE - 1).map((fp) => [fp, { fp, status: 'ringing' as PeerStatus, stream: null, ringUntil, ring }])) })
  let local: MediaStream
  try {
    local = await media(video)
  } catch {
    cleanup()
    return toast('Allow microphone access to call', 'ember')
  }
  if (get().id !== id) return local.getTracks().forEach((t) => t.stop())
  const hasVideo = local.getVideoTracks().length > 0
  set({ local, video: hasVideo })
  tone.ringback()
  if (!(await send({ t: 'invite', video: hasVideo, group, to: Object.keys(get().peers), r: ring }))) {
    cleanup()
    return toast("Couldn't reach the chat relay. Check your connection.", 'ember')
  }
  invited = true
  // phones with the app closed: ring them through a push notification
  useZk.getState().pushNotify(room, { kind: 'call', video: hasVideo, to: Object.keys(get().peers), call: id })
  startTimers()
}

/** Ring more people into the call I'm in (room members not in it yet). */
export function ringPeople(fps: string[]) {
  if (!inCall()) return
  const ringUntil = Date.now() + RING_MS
  const ring = rid()
  for (const fp of fps) if (fp !== me()) setPeer(fp, { status: 'ringing', stream: null, ringUntil, ring })
  send({ t: 'invite', video: get().video, group: get().group, to: fps, r: ring })
  useZk.getState().pushNotify(get().room!, { kind: 'call', video: get().video, to: fps, call: get().id! })
}

async function joinWith(video: boolean) {
  const id = get().id
  joinedAt = Date.now()
  set({ phase: 'connecting' })
  let local: MediaStream
  try {
    local = await media(video)
  } catch {
    send({ t: 'decline' })
    cleanup()
    return toast('Allow microphone access to join calls', 'ember')
  }
  if (get().id !== id) return local.getTracks().forEach((t) => t.stop())
  set({ local, video: video && local.getVideoTracks().length > 0 })
  await iceServers()
  await send({ t: 'join' })
  startTimers()
}

export async function acceptCall() {
  if (get().phase !== 'incoming' || !get().id) return
  tone.stop()
  if (incomingTimeout) clearTimeout(incomingTimeout)
  incomingTimeout = null
  await joinWith(get().video)
}

/** Join a call that's already running in a room (the "Join call" bar). */
export async function joinRunning(room: string) {
  const info = get().live[room]
  if (!info || get().phase !== 'idle') return
  if (info.n >= MAX_PEOPLE) return toast(`This call is full (${MAX_PEOPLE} people)`, 'ember')
  const r = useZk.getState().rooms.find((x) => x.id === room)
  set({ ...blank, phase: 'connecting', id: info.id, room, group: r?.kind === 'group', video: info.video, live: get().live })
  await joinWith(info.video)
}

export function declineCall() {
  if (get().phase !== 'incoming') return
  send({ t: 'decline' })
  cleanup()
}

export function hangUp() {
  if (get().phase === 'idle') return
  send({ t: 'leave' })
  cleanup()
}

export function toggleMute() {
  const muted = !get().muted
  get().local?.getAudioTracks().forEach((t) => (t.enabled = !muted))
  set({ muted })
}
export function toggleCam() {
  const camOff = !get().camOff
  get().local?.getVideoTracks().forEach((t) => (t.enabled = !camOff))
  set({ camOff })
}
/** Front ↔ back camera: swap the outgoing video track on every connection without renegotiating. */
export async function flipCam() {
  const { local, front } = get()
  if (!local) return
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: front ? 'environment' : 'user' } })
    const t = s.getVideoTracks()[0]
    if (!t) return
    for (const p of pcs.values()) await p.getSenders().find((x) => x.track?.kind === 'video')?.replaceTrack(t)
    local.getVideoTracks().forEach((o) => {
      o.stop()
      local.removeTrack(o)
    })
    local.addTrack(t)
    t.enabled = !get().camOff
    set({ front: !front, local: new MediaStream(local.getTracks()) })
  } catch {
    toast('No other camera on this device')
  }
}
export const setMini = (mini: boolean) => set({ mini })

// ── incoming signals
async function handle(sig: Signal) {
  const d = sig.data
  const t = String(d.t ?? '')
  const id = String(d.id ?? '')
  const from = sig.from
  const to = d.to
  // targeted signals: only for me
  if (typeof to === 'string' && to !== me()) return
  if (Array.isArray(to) && !to.includes(me())) {
    // a ring for others still tells me a call is running in that room
    if (t === 'invite' && get().room !== sig.room) noteLive(sig.room, id, 1, !!d.video)
    return
  }
  // call seal (verify/.../Calls.lean `connect`): only a current member of the room can reach me
  const sigRoom = useZk.getState().rooms.find((r) => r.id === sig.room)
  if (sigRoom && !sigRoom.members.includes(from)) return
  const cur = get()
  const mine = cur.id === id && cur.room === sig.room

  if (t === 'alive' && !mine) return noteLive(sig.room, id, Number(d.n) || 1, !!d.video)
  if ((t === 'leave' || t === 'end') && !mine) return dropLive(sig.room, id)

  if (t === 'invite') {
    if (mine) return // re-ring of a call I already have
    const key = `${id}:${String(d.r ?? '')}`
    if (cur.phase !== 'idle') {
      if (!seen.has(key)) send({ t: 'busy', to: from }, sig.room, id)
      seen.add(key)
      return
    }
    if (seen.has(key)) return
    seen.add(key)
    myRing = key
    noteLive(sig.room, id, 1, !!d.video)
    const room = useZk.getState().rooms.find((r) => r.id === sig.room)
    set({ ...blank, phase: 'incoming', id, room: sig.room, group: room?.kind === 'group' || !!d.group, host: from, video: !!d.video, live: get().live })
    tone.ring()
    navigator.vibrate?.([400, 200, 400])
    // 1:1: the caller's call-history entry brings the "missed call" alert; groups say it here
    incomingTimeout = setTimeout(() => get().id === id && get().phase === 'incoming' && cleanup(get().group ? `Missed call from ${nameOf(from)} in ${room?.name ?? 'a room'}` : undefined), RING_MS)
    return
  }
  if (!mine) return
  if (cur.phase === 'incoming') {
    // the call I'm being rung for ended / everyone left before I answered
    if (t === 'leave' && from === cur.host && !cur.group) cleanup() // the caller's history entry says "missed call"
    if ((t === 'join' || t === 'alive') && !cur.peers[from]) setPeer(from, { status: 'connecting' }) // who's already in
    return
  }

  switch (t) {
    case 'join':
    case 'hello':
    case 'alive':
      if (!pcs.has(from)) await meet(from)
      break
    case 'offer': {
      let p = pcs.get(from)
      if (!p) p = await makePeer(from)
      await p.setRemoteDescription({ type: 'offer', sdp: String(d.sdp) })
      await flushIce(from)
      const answer = await p.createAnswer()
      await p.setLocalDescription(answer)
      send({ t: 'answer', to: from, sdp: answer.sdp })
      break
    }
    case 'answer': {
      const p = pcs.get(from)
      if (p && p.signalingState === 'have-local-offer') {
        await p.setRemoteDescription({ type: 'answer', sdp: String(d.sdp) })
        await flushIce(from)
      }
      break
    }
    case 'ice':
      if (d.c) await addIce(from, d.c as RTCIceCandidateInit)
      break
    case 'decline':
    case 'busy':
      closePeer(from)
      setPeer(from, { status: t === 'busy' ? 'busy' : 'declined', stream: null })
      if (cur.group) toast(`${nameOf(from)} ${t === 'busy' ? 'is on another call' : 'declined'}`)
      checkEmpty()
      break
    case 'leave':
    case 'end':
      closePeer(from)
      setPeer(from, { status: 'left', stream: null })
      if (cur.group && cur.phase === 'active') toast(`${nameOf(from)} left · can't hear the rest of this call`, 'mint')
      checkEmpty()
      break
  }
}

function noteLive(room: string, id: string, n: number, video: boolean) {
  if (get().room === room && get().id === id) return
  set({ live: { ...get().live, [room]: { id, n, video, at: Date.now() } } })
}
function dropLive(room: string, id: string) {
  if (get().live[room]?.id !== id) return
  const { [room]: _gone, ...rest } = get().live
  void _gone
  set({ live: rest })
}

let wired = false
/** Listen for call signals (once, app-wide). */
export function wireCalls() {
  if (wired) return
  wired = true
  onSignal((s) => void handle(s))
  // removal seal (Calls.lean `roomUpdate`): someone removed from the room mid-call is hung up on at once
  useZk.subscribe((z) => {
    const c = get()
    if (c.phase === 'idle' || !c.room) return
    const room = z.rooms.find((r) => r.id === c.room)
    if (!room) return
    for (const fp of Object.keys(c.peers)) {
      if (room.members.includes(fp) || c.peers[fp]?.status === 'left') continue
      closePeer(fp)
      setPeer(fp, { status: 'left', stream: null })
      toast(`${nameOf(fp)} was removed · can't hear the rest of this call`, 'mint')
      checkEmpty()
    }
  })
  window.addEventListener('pagehide', () => get().phase !== 'idle' && hangUp())
  // forget calls that stopped sending "alive"
  setInterval(() => {
    const now = Date.now()
    const live = Object.fromEntries(Object.entries(get().live).filter(([, v]) => now - v.at < 20_000))
    if (Object.keys(live).length !== Object.keys(get().live).length) set({ live })
    if (seen.size > 500) seen = new Set()
  }, 5000)
  // inspection hooks (same pattern as window.__zk / __map): used by e2e/call-live.mjs
  Object.assign(window, { __call: useCall, __callPc: (fp?: string) => (fp ? pcs.get(fp) : pcs.values().next().value) ?? null })
}

// ── ring / ringback tones (WebAudio, no files)
const tone = (() => {
  let ctx: AudioContext | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  const beep = (f: number[], dur: number, vol: number) => {
    try {
      ctx ??= new AudioContext()
      if (ctx.state === 'suspended') ctx.resume()
      const g = ctx.createGain()
      g.gain.setValueAtTime(0, ctx.currentTime)
      g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.03)
      g.gain.setValueAtTime(vol, ctx.currentTime + dur - 0.05)
      g.gain.linearRampToValueAtTime(0, ctx.currentTime + dur)
      g.connect(ctx.destination)
      for (const hz of f) {
        const o = ctx.createOscillator()
        o.frequency.value = hz
        o.connect(g)
        o.start()
        o.stop(ctx.currentTime + dur)
      }
    } catch {
      /* audio blocked until the user taps */
    }
  }
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  const loop = (fn: () => void, every: number) => {
    stop()
    fn()
    timer = setInterval(fn, every)
  }
  return {
    ring: () => loop(() => { beep([880, 1320], 0.35, 0.12); setTimeout(() => beep([880, 1320], 0.35, 0.12), 450) }, 2400),
    ringback: () => loop(() => beep([440, 480], 1.2, 0.05), 3500),
    stop,
  }
})()
