import { useEffect } from 'react'
import { useStore } from '../store'
import { addExternalEvents } from '../data/mock'
import { fetchEvent, fetchMine, fetchNear, toVEvent, useEvents, useTicket } from '../lib/userEvents'
import type { VEvent } from '../lib/types'

/** Loads OPINION-created events: public ones around the city go on the map; mine feed the calendar; ?event=<id> opens one. */
export function useUserEvents() {
  const cityId = useStore((s) => s.city.id)
  const accountId = useStore((s) => s.account?.id ?? null)

  useEffect(() => {
    let dead = false
    const [lng, lat] = useStore.getState().city.center
    fetchNear(lat, lng).then((list) => {
      if (dead) return
      useEvents.getState().setNear(list)
      const v = list.map(toVEvent).filter((x): x is VEvent => !!x)
      if (v.length && addExternalEvents(cityId, v)) useStore.getState().refreshCity()
    })
    return () => {
      dead = true
    }
  }, [cityId])

  useEffect(() => {
    fetchMine().then((l) => l && useEvents.getState().setMine(l))
  }, [accountId])

  // ?ticket=<code>: a scanned QR / the ticket email → the ticket (or the host's check-in screen)
  useEffect(() => {
    const code = new URLSearchParams(location.search).get('ticket')
    if (code && /^[A-Za-z0-9_-]{20,40}$/.test(code)) useTicket.getState().open(code)
  }, [])

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('event')
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) return
    fetchEvent(id).then((e) => {
      if (!e) return useStore.getState().toast('That event was not found', 'ember')
      useEvents.getState().openDetail(e)
      if (e.lat !== null && e.lng !== null) useStore.getState().flyTo(e.lng, e.lat, 16.4)
    })
  }, [])
}
