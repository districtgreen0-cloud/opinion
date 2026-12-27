import { useEffect } from 'react'
import { useStore } from '../store'
import { cityData } from '../data/mock'
import { LIVE, fetchFeed, fetchHexCounts, fetchJobs } from '../lib/api'
import { km } from '../lib/format'

/** Loads the real feed, jobs and hex counts from the worker, and runs the "you are earning" tick. No simulated posts. */
export function useMockRealtime() {
  const cityId = useStore((s) => s.city.id)

  useEffect(() => {
    if (LIVE) {
      fetchFeed().then((list) => list?.forEach((c) => useStore.getState().addComment(c)))
      fetchJobs().then((list) => list?.forEach((c) => useStore.getState().upsertPost(c)))
      fetchHexCounts().then((c) => c && useStore.getState().setHexCounts(c))
    }
    const timers: ReturnType<typeof setTimeout>[] = []

    // "you are earning": +1 pt every 3s while your radar overlaps activity
    const earn = () => {
      const s = useStore.getState()
      if (s.pos && isEarning()) s.award(1)
      timers.push(setTimeout(earn, 3000))
    }
    timers.push(setTimeout(earn, 3000))
    return () => timers.forEach(clearTimeout)
  }, [cityId])
}

export function isEarning(): boolean {
  const s = useStore.getState()
  if (!s.pos) return false
  const d = cityData(s.city)
  return d.events.some((e) => km(s.pos!.lat, s.pos!.lng, e.lat, e.lng) < 0.6)
}
