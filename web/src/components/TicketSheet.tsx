import { useEffect, useState } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import { apiUrl, checkIn, deviceWallet, fetchTicket, useTicket, type Ticket } from '../lib/userEvents'
import { reduced, Icon } from './bits'

const when = (t: Ticket['event']) => {
  const s = new Date(t.startsAt)
  return `${s.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${s.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
}

/**
 * A guest's ticket (QR for the door, Apple / Google Wallet) — opened from the event page, the ticket email or a
 * scanned QR (?ticket=<code>). When the event's host opens it (scanning at the door), it becomes a check-in screen.
 */
export default function TicketSheet() {
  const code = useTicket((s) => s.code)
  return code ? <Sheet code={code} /> : null
}

function Sheet({ code }: { code: string }) {
  const close = () => useTicket.getState().open(null)
  const toast = useStore((s) => s.toast)
  const account = useStore((s) => s.account?.id)
  const [t, setT] = useState<Ticket | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetchTicket(code).then((r) => {
      if (!r.ok) return setState('missing')
      setT(r.data.ticket)
      setState('ok')
    })
  }, [code, account])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', k)
    if (!reduced()) gsap.fromTo('.ticket-card', { y: 30, opacity: 0, rotateX: 12 }, { y: 0, opacity: 1, rotateX: 0, duration: 0.6, ease: 'expo.out' })
    return () => window.removeEventListener('keydown', k)
  }, [])

  const doCheckIn = async () => {
    setBusy(true)
    const r = await checkIn(code)
    setBusy(false)
    if (r.ok) {
      setResult({ ok: true, text: `@${r.data.holder} checked in` })
      setT((x) => (x ? { ...x, checkedInAt: r.data.at } : x))
      toast(`@${r.data.holder} is in`, 'mint')
    } else {
      const why: Record<string, string> = { already_checked_in: 'Already checked in', not_valid: 'Not valid: not approved or the event is cancelled', forbidden: 'Only the host can check guests in', sign_in_required: 'Sign in as the host to check in' }
      setResult({ ok: false, text: why[r.error] ?? "Couldn't check in" })
    }
  }

  return (
    <div className="fixed inset-0 z-[66] flex overflow-y-auto bg-black/70 p-4 backdrop-blur-md" role="dialog" aria-modal aria-label="Ticket" onClick={(e) => e.target === e.currentTarget && close()}>
      <div
        className="ticket-card ce-shell relative m-auto w-full max-w-[380px] shrink-0 overflow-hidden rounded-[26px]"
        style={{ perspective: 800, ...(t?.body ? { backgroundImage: `url("${apiUrl(t.body)}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}) }}
      >
        <button onClick={close} className="absolute top-3 right-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/40 text-white backdrop-blur" aria-label="Close"><Icon name="close" className="h-4 w-4" /></button>
        {state === 'loading' ? (
          <p className="p-10 text-center text-[13px] text-fog">Loading ticket…</p>
        ) : state === 'missing' || !t ? (
          <p className="p-10 text-center text-[13px] text-fog">This ticket was not found.</p>
        ) : (
          <>
            {t.body && t.cover ? (
              // the host's design: body all around, the event image as the main card
              <div className="px-8 pt-8">
                <img src={apiUrl(t.cover)} alt="" className="aspect-square w-full rounded-[18px] object-cover shadow-[0_14px_36px_rgba(0,0,0,.45)]" />
              </div>
            ) : (
              // older events: generated art in the cover's colours
              <div className="relative h-[118px] w-full overflow-hidden bg-cover bg-center" style={{ backgroundImage: `url("${apiUrl(t.art)}")` }}>
                <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[#14161b]" />
              </div>
            )}
            <div className={t.body ? 'mx-3 mt-4 mb-3 overflow-hidden rounded-[22px] border border-white/12 bg-[rgba(12,13,17,.74)] pt-5 backdrop-blur-md' : ''}>
            <div className={t.body ? 'px-6' : '-mt-3 px-6'}>
              <div className="text-[10px] tracking-[0.28em] text-fog uppercase">OPINION · {t.isHost ? 'Check-in' : 'Ticket'}</div>
              <h2 className="font-display mt-1.5 pr-8 text-[24px] leading-tight font-semibold text-white">{t.event.title}</h2>
              <p className="mt-1 text-[13px] text-fog">
                {when(t.event)} · {t.event.lat === null ? 'Online' : t.event.venue}
              </p>
            </div>
            <div className="relative mx-6 mt-5 grid place-items-center rounded-[20px] bg-white p-4">
              <img src={apiUrl(t.qr)} alt={`Ticket QR for @${t.holder}`} width={232} height={232} className={`h-[232px] w-[232px] ${!t.valid || t.checkedInAt ? 'opacity-25' : ''}`} />
              {(t.checkedInAt || !t.valid) && (
                <span className={`absolute rotate-[-12deg] rounded-xl border-4 px-3 py-1 text-[22px] font-black tracking-widest uppercase ${t.checkedInAt ? 'border-[#0a8a55] text-[#0a8a55]' : 'border-[#d33] text-[#d33]'}`}>
                  {t.checkedInAt ? 'Checked in' : 'Not valid'}
                </span>
              )}
            </div>
            {/* perforation */}
            <div className="relative my-4 h-px border-t border-dashed border-white/15">
              <span className="absolute -top-3 -left-3 h-6 w-6 rounded-full bg-black/70" />
              <span className="absolute -top-3 -right-3 h-6 w-6 rounded-full bg-black/70" />
            </div>
            <div className="grid grid-cols-2 gap-3 px-6 text-[12px]">
              <div>
                <div className="text-fog">Guest</div>
                <div className="truncate text-[14px] text-white">@{t.holder}</div>
              </div>
              <div>
                <div className="text-fog">Ticket</div>
                <div className="font-mono text-[14px] text-white">{t.short}</div>
              </div>
              <div>
                <div className="text-fog">Host</div>
                <div className="truncate text-[14px] text-white">@{t.event.host}</div>
              </div>
              <div>
                <div className="text-fog">Price</div>
                <div className="text-[14px] text-white">{t.event.priceUsdc > 0 ? `${t.event.priceUsdc} USDC` : 'Free'}</div>
              </div>
            </div>
            <div className="space-y-2 px-6 pt-5 pb-6">
              {t.isHost ? (
                <>
                  {result && <p className={`text-center text-[14px] font-medium ${result.ok ? 'text-[#14f195]' : 'text-[#ff8a8a]'}`}>{result.text}</p>}
                  {!t.checkedInAt && t.valid && (
                    <button disabled={busy} onClick={doCheckIn} className="w-full rounded-2xl bg-[#14f195] py-3.5 text-[16px] font-bold text-black disabled:opacity-50">
                      {busy ? '…' : `Check in @${t.holder}`}
                    </button>
                  )}
                  {t.checkedInAt && !result && <p className="text-center text-[13px] text-fog">Checked in {new Date(t.checkedInAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>}
                </>
              ) : (
                <>
                  <WalletButtons t={t} />
                  <a href={apiUrl(t.qr)} download={`opinion-ticket-${t.short}.png`} className="flex w-full items-center justify-center rounded-2xl py-2.5 text-[13px] text-fog ring-1 ring-white/12 hover:text-white">
                    <span className="inline-ic"><Icon name="download" className="h-3.5 w-3.5" />Save QR image</span>
                  </a>
                  <p className="text-center text-[11.5px] text-fog">Show this QR at the door. Screen brightness up helps.</p>
                </>
              )}
            </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Wallet buttons, this device's wallet first (iPhone → Apple, Android → Google). Hidden until the wallets are set up. */
export function WalletButtons({ t }: { t: Ticket }) {
  const dev = deviceWallet()
  const apple = t.appleWallet && (
    <a key="a" href={apiUrl(t.appleWallet)} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-black py-3 text-[14px] font-semibold text-white ring-1 ring-white/20">
       Add to Apple Wallet
    </a>
  )
  const google = t.googleWallet && (
    <a key="g" href={apiUrl(t.googleWallet)} target="_blank" rel="noreferrer" className="flex w-full items-center justify-center gap-2 rounded-2xl bg-black py-3 text-[14px] font-semibold text-white ring-1 ring-white/20">
      Add to Google Wallet
    </a>
  )
  if (!apple && !google) return null
  return <div className="space-y-2">{dev === 'google' ? [google, apple] : [apple, google]}</div>
}
