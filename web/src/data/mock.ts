import type { City, Comment, CrewMessage, Epoch, Friend, Listing, VEvent } from '../lib/types'
import { toCell, disk, cellCenter, ringDistance } from '../lib/h3'

export const CITIES: City[] = [
  { id: 'ldn', name: 'London', center: [-0.1172, 51.5108], zoom: 16.2, bearing: -24, district: 'Strand · Olympia · Solana week' },
  { id: 'nyc', name: 'New York', center: [-73.9845, 40.7262], zoom: 15.6, bearing: -28, district: 'East Village' },
  { id: 'sf', name: 'San Francisco', center: [-122.4005, 37.7845], zoom: 15.7, bearing: 28, district: 'SoMa · Moscone · Union Square' },
  { id: 'bgd', name: 'Beograd', center: [20.4560, 44.8112], zoom: 15.6, bearing: -30, district: 'Savamala · Old Railway Station' },
  { id: 'ns', name: 'Novi Sad', center: [19.8452, 45.2551], zoom: 15.6, bearing: -12, district: 'Centar · Liman' },
  { id: 'rom', name: 'Roma', center: [12.4922, 41.8902], zoom: 15.9, bearing: -18, district: 'Colosseo · Monti · Fori Imperiali' },
]

/** Rome: the Colosseum hologram replaces this event's generic beacon (map/colosseumArt.ts). */
export const COLOSSEUM_EVENT = 'rom-colosseum'
export const COLOSSEUM_URL = 'https://www.colosseum.com/'

export const HANDLES = [
  '@nyx', '@solene', '@kairo', '@mira.wav', '@dex', '@lumen', '@ozzy', '@vela',
  '@juno', '@teo', '@sasha', '@rook', '@ines', '@bash', '@noor', '@kit',
]

/**
 * London · Solana week (real dates & venues; times in UK time).
 * Breakpoint 2026: solana.com/breakpoint · Demo Day + Hacker House: luma.com/sol-demo-day
 * The last three are sample side events for the demo.
 */
/** event → glass 3D landmark (Breakpoint at Olympia and the Hacker House at Somerset House have ended, so none for now) */
export const LANDMARK_EVENT: Record<string, 'olympia' | 'somerset'> = {}
const LONDON_EVENTS = (): VEvent[] => {
  const d = (s: string) => Date.parse(s)
  const now = Date.now()
  const status = (a: number, b: number): VEvent['status'] => (now >= a && now <= b ? 'live' : 'upcoming')
  const mk = (e: Omit<VEvent, 'status'>): VEvent => ({ ...e, status: status(e.startsAt, e.endsAt) })
  // finished events drop off the map
  return [
    mk({ id: 'ldn-s1', title: 'Validators After Dark', host: 'Sample side event', venue: 'Covent Garden', lat: 51.5118, lng: -0.1230, startsAt: d('2026-11-14T19:00:00Z'), endsAt: d('2026-11-15T01:00:00Z'), cover: 'linear-gradient(135deg,#050505,#9945ff)', lumaUrl: 'https://luma.com/discover', attendees: 220 }),
    mk({ id: 'ldn-s2', title: 'Builders Breakfast', host: 'Sample side event', venue: 'Kensington', lat: 51.4995, lng: -0.1985, startsAt: d('2026-11-16T07:30:00Z'), endsAt: d('2026-11-16T09:30:00Z'), cover: 'linear-gradient(135deg,#050505,#14f195)', lumaUrl: 'https://luma.com/discover', attendees: 90 }),
    mk({ id: 'ldn-s3', title: 'Thames Afterparty', host: 'Sample side event', venue: 'Victoria Embankment', lat: 51.5085, lng: -0.1205, startsAt: d('2026-11-17T21:00:00Z'), endsAt: d('2026-11-18T03:00:00Z'), cover: 'linear-gradient(135deg,#1a0636,#00c2ff)', lumaUrl: 'https://luma.com/discover', attendees: 350 }),
  ].filter((e) => e.endsAt > now)
}


// ambient notes: real, useful, upbeat — the kind of thing you would want from someone standing where you stand




export type CityData = {
  events: VEvent[]
  comments: Comment[]
  friends: Friend[]
  people: { lng: number; lat: number; c: number }[]
  hexActivity: Map<string, number>
  poiCells: Set<string>
  crews: CrewMessage[]
  listings: Listing[]
}

const cache = new Map<string, CityData>()

// Any other city in the world: real posts only, no sample people, comments or events.
const EXTRA = new Map<string, City>()
export const isLaunchCity = (id: string) => CITIES.some((c) => c.id === id)
export const findCity = (id: string) => CITIES.find((c) => c.id === id) ?? EXTRA.get(id)
export const registerCity = (c: City) => void EXTRA.set(c.id, c)
export function cityFor(name: string, country: string, lng: number, lat: number): City {
  const known = CITIES.find((c) => Math.abs(c.center[0] - lng) < 0.3 && Math.abs(c.center[1] - lat) < 0.3)
  return known ?? { id: `x:${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}:${lng.toFixed(1)}`, name, center: [lng, lat], zoom: 15.6, bearing: 0, district: country }
}

export function cityData(city: City): CityData {
  const hit = cache.get(city.id)
  if (hit) return hit
  if (!isLaunchCity(city.id)) {
    const empty: CityData = { events: [], comments: [], friends: [], people: [], hexActivity: new Map(), poiCells: new Set(), crews: [], listings: [] }
    cache.set(city.id, empty)
    return empty
  }
  const now = Date.now()

  const events: VEvent[] =
    city.id === 'ldn'
      ? LONDON_EVENTS().filter((e) => e.host !== 'Sample side event')
      : city.id === 'rom'
        ? [
            {
              id: COLOSSEUM_EVENT, title: 'Enter the Arena', host: 'Colosseum', venue: 'Colosseo', lat: 41.8902, lng: 12.4922,
              startsAt: now - 3600000, endsAt: now + 45 * 86400000, status: 'live', cover: 'linear-gradient(135deg,#000 0%,#2a2a33 45%,#c77dff 80%,#5de0c8 100%)',
              lumaUrl: COLOSSEUM_URL, attendees: 2600,
            },
          ]
        : []

  // hex glow only around real venues (radius in res-11 rings ≈ 45 m each); no sample people, posts, crews or listings
  const hexActivity = new Map<string, number>()
  const bump = (cell: string, v: number) => hexActivity.set(cell, Math.min(1, (hexActivity.get(cell) ?? 0) + v))
  for (const e of events) {
    const c = toCell(e.lat, e.lng)
    const radius = e.status === 'live' ? 6 : 4
    for (const h of disk(c, radius)) bump(h, (e.status === 'live' ? 0.7 : 0.35) * (1 - ringDistance(c, h) / (radius + 1)))
  }
  const poiCells = new Set(events.map((e) => toCell(e.lat, e.lng)))
  const comments: Comment[] = []
  const friends: Friend[] = []
  const people: CityData['people'] = []
  const crews: CrewMessage[] = []
  const listings: Listing[] = []

  const data = { events, comments, friends, people, hexActivity, poiCells, crews, listings }
  cache.set(city.id, data)
  return data
}



export function epochs(now = Date.now()): Epoch[] {
  const WEEK = 7 * 86400000
  // Epoch 7 is active; ends in ~1W 2D 12H 5M at first load, anchored to a stable boundary
  const end7 = now + WEEK + 2 * 86400000 + 12 * 3600000 + 5 * 60000
  return [7, 6, 5, 4].map((n) => ({
    n,
    endsAt: end7 - (7 - n) * WEEK,
    startsAt: end7 - (8 - n) * WEEK - 2 * WEEK,
    pool: 1_000_000,
    earned: n === 7 ? 0 : [0, 0, 0, 0, 1240.5, 862.25, 410][n],
    claimed: n === 4,
  }))
}

export { cellCenter }

/**
 * Merge live events (Luma iCal / Eventbrite) into a city. Replaces the cached CityData with a new object so
 * memoised consumers recompute once the store swaps in a fresh `city` reference. Returns how many were new.
 */
export function addExternalEvents(cityId: City['id'], incoming: VEvent[]): number {
  const city = findCity(cityId)
  if (!city) return 0
  const d = cityData(city)
  const known = new Set(d.events.map((e) => e.id))
  const fresh = incoming.filter((e) => !known.has(e.id))
  if (!fresh.length) return 0
  const hexActivity = new Map(d.hexActivity)
  for (const e of fresh) {
    const c = toCell(e.lat, e.lng)
    for (const h of disk(c, 2)) {
      const glow = (e.status === 'live' ? 0.6 : 0.3) * (1 - ringDistance(c, h) / 3)
      hexActivity.set(h, Math.min(1, (hexActivity.get(h) ?? 0) + glow))
    }
  }
  const poiCells = new Set(d.poiCells)
  for (const e of fresh) poiCells.add(toCell(e.lat, e.lng))
  cache.set(cityId, { ...d, events: [...d.events, ...fresh], hexActivity, poiCells })
  return fresh.length
}
