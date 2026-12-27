import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Avatar, Icon } from './bits'
import { checkinGuest, fetchCheckins, type CheckinGuest, type CheckinResult } from '../lib/userEvents'

type Flash = { kind: 'ok' | 'warn' | 'bad'; title: string; sub: string }
const HOLD_MS = 2200 // how long a result stays up before scanning resumes

/** Beep + buzz so the door person doesn't have to look at the screen. */
function feedback(kind: Flash['kind']) {
  try {
    navigator.vibrate?.(kind === 'ok' ? 80 : [60, 60, 60, 60, 120])
  } catch {
    /* no vibration */
  }
  try {
    const A = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new A()
    const tones = kind === 'ok' ? [880, 1320] : kind === 'warn' ? [660, 660] : [220, 180]
    tones.forEach((f, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = kind === 'bad' ? 'square' : 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.14)
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.14 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.14 + 0.12)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.14)
      o.stop(ctx.currentTime + i * 0.14 + 0.14)
    })
    setTimeout(() => ctx.close().catch(() => {}), 800)
  } catch {
    /* no audio */
  }
}

const describe = (r: CheckinResult): Flash => {
  const at = r.at ? new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
  switch (r.result) {
    case 'checked_in':
      return { kind: 'ok', title: `@${r.holder}`, sub: 'Checked in ✓ Welcome!' }
    case 'already':
      return { kind: 'warn', title: `@${r.holder}`, sub: `Already checked in${at ? ` at ${at}` : ''}` }
    case 'not_valid':
      return { kind: 'bad', title: r.holder ? `@${r.holder}` : 'Not valid', sub: 'Not approved, or the event was cancelled' }
    case 'wrong_event':
      return { kind: 'bad', title: 'Wrong event', sub: `This ticket is for ${r.eventTitle || 'another event'}` }
    default:
      return { kind: 'bad', title: 'Ticket not found', sub: 'Not an OPINION ticket for this event' }
  }
}

/**
 * Host's door scanner: camera → QR (jsQR, works in iPhone Safari too) → check-in for THIS event, with a big
 * green / amber / red result, a beep and a buzz. Manual entry (8-char ticket number) and a searchable guest list
 * with one-tap check-in for dead phones. Live counter of who's in.
 */
export default function CheckinScanner({ eventId, title, onClose }: { eventId: string; title: string; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const busy = useRef(false)
  const last = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  const [cam, setCam] = useState<'starting' | 'on' | 'denied' | 'none'>('starting')
  const [torch, setTorch] = useState<boolean | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [stats, setStats] = useState<{ going: number; checkedIn: number; guests: CheckinGuest[] } | null>(null)
  const [tab, setTab] = useState<'scan' | 'list'>('scan')
  const [manual, setManual] = useState('')
  const [q, setQ] = useState('')

  const refresh = useCallback(() => {
    fetchCheckins(eventId).then((r) => r.ok && setStats(r.data))
  }, [eventId])
  useEffect(() => {
    refresh()
    const id = setInterval(refresh, 10_000) // other door scanners update the count too
    return () => clearInterval(id)
  }, [refresh])

  const show = useCallback(
    (r: CheckinResult) => {
      const f = describe(r)
      setFlash(f)
      feedback(f.kind)
      if (r.result === 'checked_in') refresh()
      setTimeout(() => {
        setFlash(null)
        busy.current = false
      }, HOLD_MS)
    },
    [refresh],
  )

  const submit = useCallback(
    async (body: { code?: string; short?: string; accountId?: string }) => {
      busy.current = true
      const r = await checkinGuest(eventId, body)
      if (!r.ok) {
        setFlash({ kind: 'bad', title: r.error === 'forbidden' ? 'Only the host can check in' : 'Network error', sub: 'Try again' })
        feedback('bad')
        setTimeout(() => {
          setFlash(null)
          busy.current = false
        }, HOLD_MS)
        return
      }
      show(r.data)
    },
    [eventId, show],
  )

  // camera + decode loop
  useEffect(() => {
    if (tab !== 'scan') return
    let dead = false
    let raf = 0
    let lastTick = 0
    let decode: ((d: Uint8ClampedArray, w: number, h: number, o?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' }) => { data: string } | null) | null = null
    ;(async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setCam('none')
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        if (dead) return s.getTracks().forEach((t) => t.stop())
        stream.current = s
        const v = video.current!
        v.srcObject = s
        await v.play().catch(() => {})
        const caps = (s.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean }
        setTorch(caps.torch ? false : null)
        setCam('on')
        decode = (await import('jsqr')).default
      } catch (e) {
        setCam((e as DOMException)?.name === 'NotAllowedError' ? 'denied' : 'none')
        return
      }
      const loop = (t: number) => {
        if (dead) return
        raf = requestAnimationFrame(loop)
        if (busy.current || !decode || t - lastTick < 140) return
        lastTick = t
        const v = video.current
        if (!v || v.readyState < 2 || !v.videoWidth) return
        const w = 640
        const h = Math.round((v.videoHeight / v.videoWidth) * w)
        const c = (canvas.current ??= document.createElement('canvas'))
        c.width = w
        c.height = h
        const x = c.getContext('2d', { willReadFrequently: true })!
        x.drawImage(v, 0, 0, w, h)
        const hit = decode(x.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
        if (!hit?.data) return
        const now = Date.now()
        if (hit.data === last.current.text && now - last.current.at < 4000) return // same QR still in front of the lens
        last.current = { text: hit.data, at: now }
        submit({ code: hit.data })
      }
      raf = requestAnimationFrame(loop)
    })()
    return () => {
      dead = true
      cancelAnimationFrame(raf)
      stream.current?.getTracks().forEach((t) => t.stop())
      stream.current = null
    }
  }, [tab, submit])

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] })
      setTorch(!torch)
    } catch {
      setTorch(null)
    }
  }

  const list = useMemo(() => (stats?.guests ?? []).filter((g) => !q || g.handle.toLowerCase().includes(q.toLowerCase()) || (g.short ?? '').includes(q.toUpperCase())), [stats, q])
  const pct = stats && stats.going ? Math.round((stats.checkedIn / stats.going) * 100) : 0

  return createPortal(
    <div className="fixed inset-0 z-[75] flex flex-col bg-black text-white" role="dialog" aria-modal aria-label="Check-in scanner">
      <header className="flex items-center gap-3 px-4 pt-[max(14px,env(safe-area-inset-top))] pb-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] tracking-[0.25em] text-white/50 uppercase">Check-in</div>
          <div className="truncate text-[16px] font-semibold">{title}</div>
        </div>
        <div className="text-right">
          <div className="num text-[20px] leading-none font-bold">
            {stats?.checkedIn ?? '–'}
            <span className="text-[13px] text-white/50"> / {stats?.going ?? '–'}</span>
          </div>
          <div className="text-[10px] text-white/50">checked in</div>
        </div>
        <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full bg-white/10" aria-label="Close scanner"><Icon name="close" className="h-[18px] w-[18px]" /></button>
      </header>
      <div className="mx-4 h-1 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-[#14f195] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="mx-4 mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[.06] p-1" role="tablist">
        {(['scan', 'list'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`inline-ic justify-center rounded-xl py-2 text-[13px] font-medium ${tab === t ? 'bg-white text-black' : 'text-white/70'}`}>
            <Icon name={t === 'scan' ? 'scan' : 'users'} className="h-4 w-4" loop={t === 'scan' && tab === 'scan'} />{t === 'scan' ? 'Scan' : `Guests${stats ? ` · ${stats.going}` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'scan' ? (
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-[24px] bg-[#0b0c0f]">
            <video ref={video} playsInline muted autoPlay className="h-full w-full object-cover" />
            {cam === 'on' && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div className="relative aspect-square w-[64%] max-w-[300px]">
                  {['top-0 left-0 border-t-4 border-l-4 rounded-tl-2xl', 'top-0 right-0 border-t-4 border-r-4 rounded-tr-2xl', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl'].map((c) => (
                    <span key={c} className={`absolute h-10 w-10 border-white ${c}`} />
                  ))}
                  <span className="scan-line absolute inset-x-3 top-0 h-0.5 rounded-full bg-[#14f195] shadow-[0_0_12px_#14f195]" />
                </div>
              </div>
            )}
            {cam !== 'on' && (
              <div className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] text-white/70">
                {cam === 'starting' ? 'Starting camera…' : cam === 'denied' ? 'Camera blocked. Allow camera access for this site in your browser settings, or enter the ticket number below.' : 'No camera available. Enter the ticket number below.'}
              </div>
            )}
            {torch !== null && (
              <button onClick={toggleTorch} className={`absolute top-3 right-3 grid h-11 w-11 place-items-center rounded-full ${torch ? 'bg-white text-black' : 'bg-black/50 text-white'} backdrop-blur`} aria-label={torch ? 'Torch off' : 'Torch on'}>
                <Icon name="flashlight" className="h-5 w-5" />
              </button>
            )}
            {flash && (
              <div className={`absolute inset-0 grid place-items-center p-6 text-center ${flash.kind === 'ok' ? 'bg-[#0a8a55]/95' : flash.kind === 'warn' ? 'bg-[#b7791f]/95' : 'bg-[#b42323]/95'}`} role="status" aria-live="assertive">
                <div>
                  <div className="grid place-items-center"><Icon name={flash.kind === 'ok' ? 'check' : flash.kind === 'warn' ? 'warn' : 'close'} className="h-20 w-20" strokeWidth={1.4} /></div>
                  <div className="mt-3 text-[26px] font-bold break-all">{flash.title}</div>
                  <div className="mt-1 text-[15px] text-white/90">{flash.sub}</div>
                </div>
              </div>
            )}
          </div>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const v = manual.trim()
              if (!v) return
              setManual('')
              submit(v.length > 12 ? { code: v } : { short: v })
            }}
          >
            <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Ticket number, e.g. Q095TZGN" aria-label="Ticket number" autoCapitalize="characters" autoCorrect="off" spellCheck={false} className="min-w-0 flex-1 rounded-2xl bg-white/10 px-4 py-3 font-mono text-[15px] tracking-wider text-white outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-white/40" />
            <button disabled={!manual.trim()} className="rounded-2xl bg-white px-4 text-[14px] font-semibold text-black disabled:opacity-40">Check in</button>
          </form>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search guest or ticket number" aria-label="Search guests" className="mb-2 rounded-2xl bg-white/10 px-4 py-3 text-[14px] text-white outline-none placeholder:text-white/40" />
          <ul className="scroll-thin min-h-0 flex-1 space-y-1.5 overflow-y-auto">
            {stats && list.length === 0 && <li className="py-6 text-center text-[13px] text-white/50">{stats.going ? 'No match.' : 'No approved guests yet.'}</li>}
            {list.map((g) => (
              <li key={g.accountId} className="flex items-center gap-3 rounded-2xl bg-white/[.05] px-3 py-2.5">
                <Avatar id={g.avatar || 'av:0'} handle={g.handle} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px]">@{g.handle}</div>
                  <div className="font-mono text-[11px] text-white/45">{g.short ?? 'no ticket yet'}</div>
                </div>
                {g.checkedInAt ? (
                  <span className="inline-ic text-[12px] text-[#14f195]"><Icon name="check" className="h-3.5 w-3.5" draw={false} />{new Date(g.checkedInAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                ) : (
                  <button onClick={() => submit({ accountId: g.accountId }).then(refresh)} className="rounded-xl bg-[#14f195] px-3 py-1.5 text-[12.5px] font-semibold text-black">
                    Check in
                  </button>
                )}
              </li>
            ))}
          </ul>
          {flash && (
            <div className={`mt-2 rounded-2xl px-4 py-3 text-center text-[14px] font-semibold ${flash.kind === 'ok' ? 'bg-[#0a8a55]' : flash.kind === 'warn' ? 'bg-[#b7791f]' : 'bg-[#b42323]'}`} role="status">
              {flash.title} · {flash.sub}
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  )
}
