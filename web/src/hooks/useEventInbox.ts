import { useEffect } from 'react'
import { useStore } from '../store'
import { LIVE } from '../lib/api'
import { fetchInbox, useInbox } from '../lib/userEvents'

const POLL_MS = 20_000
const key = (acc: string) => `opinion:inboxSeen:${acc}`
const readSeen = (acc: string) => {
  try {
    return Number(localStorage.getItem(key(acc))) || 0
  } catch {
    return 0
  }
}
const crewKey = (acc: string) => `opinion:crewSeen:${acc}`
function readCrewSeen(acc: string): Record<string, number> {
  try {
    const m = JSON.parse(localStorage.getItem(crewKey(acc)) ?? 'null') as Record<string, number> | null
    if (m && m._base) return m
  } catch {
    /* fallthrough */
  }
  const fresh = { _base: Date.now() } // first run on this device: older chat is not "new"
  try {
    localStorage.setItem(crewKey(acc), JSON.stringify(fresh))
  } catch {
    /* private mode */
  }
  return fresh
}
/** An event chat was read up to `at` (its newest message). Clears that chat from the Crews badge. */
export function markCrewSeen(eventId: string, at = Date.now()) {
  const acc = useStore.getState().account?.id
  if (!acc) return
  const cur = useInbox.getState().crewSeen
  if ((cur[eventId] ?? 0) >= at) return
  const next = { ...cur, [eventId]: at }
  try {
    localStorage.setItem(crewKey(acc), JSON.stringify(next))
  } catch {
    /* private mode */
  }
  useInbox.getState().set({ crewSeen: next })
}

/** Mark everything up to now as seen (the calendar / inbox was opened). */
export function markInboxSeen() {
  const acc = useStore.getState().account?.id
  if (!acc) return
  const now = Date.now()
  try {
    localStorage.setItem(key(acc), String(now))
  } catch {
    /* private mode */
  }
  useInbox.getState().set({ seen: now })
}

/**
 * Host + guest notifications for OPINION events: join requests, new guests, crew chat messages, approvals.
 * Polls while the app is open (and on focus); toasts what's new since the last poll.
 */
export function useEventInbox() {
  const acc = useStore((s) => s.account?.id ?? null)
  useEffect(() => {
    if (!LIVE || !acc) {
      useInbox.getState().set({ requests: [], messages: [], updates: [], seen: 0, crewSeen: {} })
      return
    }
    const seen = readSeen(acc)
    useInbox.getState().set({ seen, crewSeen: readCrewSeen(acc) })
    let last = 0 // newest timestamp already announced (0 = first poll: show the badge, don't spam toasts)
    let dead = false
    const tick = async () => {
      if (document.visibilityState === 'hidden') return
      const r = await fetchInbox(Date.now() - 14 * 86400000) // badges are worked out on the device from the seen markers
      if (dead || !r.ok) return
      const { requests, messages, updates } = r.data
      const st = useStore.getState()
      // the chat you're reading right now is read
      if (st.tab === 'crews' && st.crewEventId) {
        const newest = messages.filter((m) => m.eventId === st.crewEventId).reduce((a, m) => Math.max(a, m.createdAt), 0)
        if (newest) markCrewSeen(st.crewEventId, newest)
      }
      useInbox.getState().set({ requests, messages, updates })
      if (last) {
        for (const q of requests.filter((x) => x.createdAt > last).reverse())
          st.toast(q.status === 'going' ? `@${q.handle} is going to ${q.eventTitle}` : q.status === 'waitlist' ? `@${q.handle} joined the waitlist · ${q.eventTitle}` : `@${q.handle} asked to join ${q.eventTitle}`, 'violet')
        for (const m of messages.filter((x) => x.createdAt > last && !(st.tab === 'crews' && st.crewEventId === x.eventId)).slice(0, 3).reverse())
          st.toast(`💬 @${m.handle} in ${m.eventTitle}: ${m.text.length > 60 ? m.text.slice(0, 59) + '…' : m.text}`, 'mint')
        for (const u of updates.filter((x) => x.updatedAt > last))
          st.toast(u.status === 'going' ? `✓ You're approved for ${u.eventTitle}` : `Your request for ${u.eventTitle} was declined`, u.status === 'going' ? 'mint' : 'ember')
      }
      last = Math.max(r.data.now - 1, ...requests.map((x) => x.createdAt), ...messages.map((x) => x.createdAt), ...updates.map((x) => x.updatedAt))
    }
    tick()
    const id = setInterval(tick, POLL_MS)
    const onVis = () => document.visibilityState === 'visible' && tick()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      dead = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [acc])
}
