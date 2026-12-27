/**
 * Call history in ZK Chat: when a call ends, whoever started it posts one small *encrypted* chat message that
 * describes it (missed / declined / busy / finished + duration). It is an ordinary message envelope, so it syncs,
 * counts as unread and survives reloads like any other message — the relay can't tell it apart from text.
 */
export type CallRecord = { k: 'missed' | 'declined' | 'busy' | 'ended'; v: boolean; d?: number; g?: boolean }
const TAG = '⁣call⁣' // invisible separator + word: nothing a person types by accident

export const encodeRecord = (r: CallRecord) => TAG + JSON.stringify(r)
export function parseRecord(text: string | null | undefined): CallRecord | null {
  if (!text || !text.startsWith(TAG)) return null
  try {
    const r = JSON.parse(text.slice(TAG.length)) as CallRecord
    return r && typeof r.k === 'string' ? r : null
  } catch {
    return null
  }
}
export const fmtDur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)

/** "Missed video call", "Voice call · 3:12"… from the point of view of the reader (`mine` = I started it). */
export function recordLabel(r: CallRecord, mine: boolean): string {
  const what = `${r.g ? 'Group ' : ''}${r.v ? 'video' : 'voice'} call`
  const What = what[0]!.toUpperCase() + what.slice(1)
  if (r.k === 'ended') return `${What} · ${fmtDur(r.d ?? 0)}`
  if (r.k === 'missed') return mine ? `${What} · no answer` : `Missed ${what}`
  if (r.k === 'declined') return mine ? `${What} · declined` : `Declined ${what}`
  return mine ? `${What} · busy` : `Missed ${what} (you were busy)`
}
export const isMissedFor = (r: CallRecord, mine: boolean) => !mine && r.k !== 'ended'
