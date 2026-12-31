import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useZk, type Room } from '../zkStore'
import { shortFp } from '../lib/zk'
import { receiptFor, type Problem, type Removal } from '../lib/receipt'
import { Avatar, Icon } from './bits'

const PROBLEM: Record<Problem, string> = {
  future_key: 'The room record holds a key from a later version than the current one.',
  outsider_has_key: "Someone who isn't a member holds the current key.",
  member_missing_key: "A member doesn't have the current key yet. Reopen the chat to sync.",
}

function usePerson() {
  const z = useZk()
  return (fp: string) =>
    fp === z.me?.fp
      ? { handle: 'you', avatar: z.me.avatar }
      : { handle: z.contacts.find((c) => c.fp === fp)?.handle ?? shortFp(fp), avatar: z.contacts.find((c) => c.fp === fp)?.avatar ?? 'av:6' }
}

function Sheet({ title, onClose, children, label }: { title: string; onClose: () => void; children: React.ReactNode; label: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal aria-label={label} onClick={(e) => e.stopPropagation()} className="pop-solid msg-in w-full max-w-[400px] rounded-[24px] border border-white/12 p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-[18px] font-semibold text-white">{title}</h2>
          <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/12 bg-white/[.06] text-white/80 hover:text-white" aria-label="Close">
            <Icon name="close" className="h-4 w-4" draw={false} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

function People({ fps, dim }: { fps: string[]; dim?: boolean }) {
  const who = usePerson()
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1.5">
      {fps.map((fp) => (
        <li key={fp} className={`flex items-center gap-1.5 rounded-full border py-0.5 pr-2.5 pl-0.5 ${dim ? 'border-white/[.07] bg-white/[.03] opacity-70' : 'border-white/12 bg-white/[.07]'}`}>
          <Avatar id={who(fp).avatar} handle={who(fp).handle} size={20} />
          <span className="text-[12px] text-white/90">{who(fp).handle}</span>
        </li>
      ))}
    </ul>
  )
}

const Lean = ({ names }: { names: string }) => <p className="mt-3 font-mono text-[9.5px] leading-relaxed tracking-wide text-white/30">PROVEN IN LEAN · {names}</p>

/** 🔏 Proof Receipt for one message: who CAN read it, checked on this phone from the room's key record. */
export function ProofReceiptSheet({ room, epoch, from, onClose }: { room: Room; epoch: number; from: string; onClose: () => void }) {
  const r = receiptFor(room, epoch)
  const who = usePerson()
  const group = room.kind === 'group'
  return (
    <Sheet title="Proof Receipt" label="Proof receipt for this message" onClose={onClose}>
      <div className={`mt-2 flex items-start gap-2 rounded-2xl border px-3 py-2.5 ${r.ok ? 'border-[#14f195]/30 bg-[#14f195]/[.08]' : 'border-[#ff4d5e]/40 bg-[#ff4d5e]/10'}`}>
        <Icon name={r.ok ? 'check' : 'warn'} className={`mt-0.5 h-4 w-4 shrink-0 ${r.ok ? 'text-[#14f195]' : 'text-[#ff8a95]'}`} draw={false} />
        <div className="text-[12.5px] leading-snug">
          {r.ok ? (
            <span className="text-white/90">Checked on this phone. Only the people below can ever read this message.</span>
          ) : (
            <>
              <span className="font-medium text-[#ffb3ba]">This room's key record doesn't pass the check.</span>
              {r.problems.map((p) => (
                <span key={p} className="mt-1 block text-white/70">{PROBLEM[p]}</span>
              ))}
            </>
          )}
        </div>
      </div>

      <h3 className="mt-3.5 text-[10.5px] font-semibold tracking-[0.16em] text-white/50 uppercase">Can read it · {r.readers.length}</h3>
      <People fps={r.readers} />

      {(r.joinedLater.length > 0 || r.removedBefore.length > 0) && (
        <>
          <h3 className="mt-3.5 text-[10.5px] font-semibold tracking-[0.16em] text-white/50 uppercase">Can never read it</h3>
          {r.joinedLater.length > 0 && (
            <>
              <p className="mt-1 text-[11.5px] text-white/55">Joined after it was sent</p>
              <People fps={r.joinedLater} dim />
            </>
          )}
          {r.removedBefore.length > 0 && (
            <>
              <p className="mt-2 text-[11.5px] text-white/55">Removed before it was sent</p>
              <People fps={r.removedBefore} dim />
            </>
          )}
        </>
      )}

      <ul className="mt-3.5 space-y-1.5 text-[12px] leading-snug text-white/70">
        <li className="flex gap-2"><span className="text-[#14f195]">✓</span>This list is final. Whoever {group ? 'joins the room' : 'you add'} later can never read it.</li>
        <li className="flex gap-2"><span className="text-[#14f195]">✓</span>The relay only stores the locked text and can't read it either.</li>
        <li className="flex gap-2"><span className="text-[#14f195]">✓</span>Sent by {who(from).handle} with key v{epoch}{epoch === room.epoch ? ' (the current one)' : ''}.</li>
      </ul>
      <Lean names="check_good · readers_final · later_joiner_cannot_read · removed_never_gets_later_keys" />
    </Sheet>
  )
}

/** Removal certificate: what a removed member can no longer read, read from the key record itself. */
export function RemovalCertificateSheet({ cert, onClose }: { cert: Removal; onClose: () => void }) {
  const who = usePerson()(cert.fp)
  return (
    <Sheet title="Removal certificate" label={`Removal certificate for ${who.handle}`} onClose={onClose}>
      <div className="mt-3 flex items-center gap-3">
        <Avatar id={who.avatar} handle={who.handle} size={40} />
        <div>
          <div className="text-[15px] font-semibold text-white">{who.handle}</div>
          <div className="text-[12px] text-white/55">removed at key v{cert.epoch}</div>
        </div>
      </div>
      <div className={`mt-3 flex items-start gap-2 rounded-2xl border px-3 py-2.5 text-[12.5px] leading-snug ${cert.ok ? 'border-[#14f195]/30 bg-[#14f195]/[.08] text-white/90' : 'border-[#ff4d5e]/40 bg-[#ff4d5e]/10 text-[#ffb3ba]'}`}>
        <Icon name={cert.ok ? 'check' : 'warn'} className={`mt-0.5 h-4 w-4 shrink-0 ${cert.ok ? 'text-[#14f195]' : 'text-[#ff8a95]'}`} draw={false} />
        {cert.ok
          ? cert.readmittedAt === null
            ? `Checked on this phone: ${who.handle} can't read anything sent from key v${cert.epoch} on, and never will unless added back.`
            : `Checked on this phone: ${who.handle} couldn't read anything sent with keys v${cert.epoch}–v${cert.readmittedAt - 1}. They were added back at v${cert.readmittedAt}.`
          : "This room's key record doesn't pass the check, so this certificate can't be confirmed. Reopen the chat to sync."}
      </div>
      <p className="mt-3 text-[12px] leading-snug text-white/60">They keep what they could already read before. Calls in this room hang up on them at once.</p>
      <Lean names="removed_never_gets_later_keys · removed_cannot_hear" />
    </Sheet>
  )
}
