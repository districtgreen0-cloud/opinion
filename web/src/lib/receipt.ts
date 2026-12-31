/**
 * Proof Receipts: "who CAN read this message?", checked on this phone from the room record the relay sent.
 *
 * A line-for-line copy of the Lean checker in verify/OpinionVerify/ZkChat/Receipt.lean (`check`, `readers`) and the
 * call seal in Calls.lean (`roomUpdate`, `leave`, `connect`). The two are pinned together by `lake exe vectors`
 * + web/e2e/receipt-vectors.mjs: thousands of generated rooms, and the build fails if they ever disagree.
 *
 * What Lean proves about a passing check (theorem names in Receipt.lean / Calls.lean):
 *   check_good                 the room is in the proven-safe shape (no future keys, current key = members)
 *   current_readers_are_members  a new message is readable by exactly the members
 *   readers_final              the reader list of a sent message can never grow, whatever happens later
 *   later_joiner_cannot_read   people who join later never read it
 *   removed_never_gets_later_keys  people removed before it never read it
 *   left_cannot_hear / removed_cannot_hear  calls: leaving or being removed cuts you out at once
 */

export type Snap = { members: string[]; epoch: number; slots: [number, string[]][] }
type RoomLike = { members: string[]; epoch: number; keys: Record<string, { to: Record<string, unknown> }> }

export const snapOf = (room: RoomLike): Snap => ({
  members: room.members,
  epoch: room.epoch,
  slots: Object.entries(room.keys).map(([e, v]) => [Number(e), Object.keys(v.to)] as [number, string[]]),
})

/** holdersOf: the first slot for epoch e (List.find?), else nobody. */
export function holdersOf<T>(slots: [number, T[]][], e: number): T[] {
  const sl = slots.find((s) => s[0] === e)
  return sl ? sl[1] : []
}

/** check (Receipt.lean). */
export function check<T>(s: { members: T[]; epoch: number; slots: [number, T[]][] }): boolean {
  const cur = holdersOf(s.slots, s.epoch)
  return s.slots.every((sl) => sl[0] <= s.epoch) && cur.every((p) => s.members.includes(p)) && s.members.every((p) => cur.includes(p))
}

export type Problem = 'future_key' | 'outsider_has_key' | 'member_missing_key'
/** Why a check failed, in plain words for the receipt sheet (each item is one conjunct of `check`). */
export function problems(s: Snap): Problem[] {
  const cur = holdersOf(s.slots, s.epoch)
  const out: Problem[] = []
  if (!s.slots.every((sl) => sl[0] <= s.epoch)) out.push('future_key')
  if (!cur.every((p) => s.members.includes(p))) out.push('outsider_has_key')
  if (!s.members.every((p) => cur.includes(p))) out.push('member_missing_key')
  return out
}

export type Receipt = {
  ok: boolean
  problems: Problem[]
  /** everyone who can read it (including the sender) */
  readers: string[]
  /** current members who can't: they joined after it was sent */
  joinedLater: string[]
  /** people who could read the previous key but not this one: removed before it was sent */
  removedBefore: string[]
  epoch: number
}

export function receiptFor(room: RoomLike, epoch: number): Receipt {
  const s = snapOf(room)
  const readers = holdersOf(s.slots, epoch)
  const prev = epoch > 0 ? holdersOf(s.slots, epoch - 1) : []
  return {
    ok: check(s),
    problems: problems(s),
    readers,
    joinedLater: s.members.filter((p) => !readers.includes(p)),
    removedBefore: prev.filter((p) => !readers.includes(p)),
    epoch,
  }
}

// ── call seal (Calls.lean)
export type CallSeal<T> = { members: T[]; peers: T[] }
export const sealed = <T>(c: CallSeal<T>) => c.peers.every((p) => c.members.includes(p))
export const roomUpdate = <T>(c: CallSeal<T>, ms: T[]): CallSeal<T> => ({ members: ms, peers: c.peers.filter((q) => ms.includes(q)) })
export const leave = <T>(c: CallSeal<T>, p: T): CallSeal<T> => ({ ...c, peers: c.peers.filter((q) => q !== p) })
export const connect = <T>(c: CallSeal<T>, p: T): CallSeal<T> => (c.members.includes(p) ? { ...c, peers: [p, ...c.peers] } : c)

// ── removal certificates (Keys.lean `removed_never_gets_later_keys`)
export type Removal = { fp: string; epoch: number; readmittedAt: number | null; ok: boolean }
/** Everyone who held key v(e-1) but not v(e) was removed at v(e), read from the key record itself (not the relay's
 * log). They hold no key from v(e) until they are (if ever) added back; `ok` is the room check that makes Lean's
 * removed_never_gets_later_keys apply to every later rotation too. */
export function removals(room: RoomLike): Removal[] {
  const s = snapOf(room)
  const fine = check(s)
  const out: Removal[] = []
  for (let e = 1; e <= s.epoch; e++) {
    const now = holdersOf(s.slots, e)
    for (const fp of holdersOf(s.slots, e - 1)) {
      if (now.includes(fp)) continue
      let back: number | null = null
      for (let k = e + 1; k <= s.epoch && back === null; k++) if (holdersOf(s.slots, k).includes(fp)) back = k
      out.push({ fp, epoch: e, readmittedAt: back, ok: fine })
    }
  }
  return out.reverse()
}
