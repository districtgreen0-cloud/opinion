import { mapHandle } from '../map/handle'
import { km } from './format'

/**
 * One search box for the map: coordinates, businesses already on the map (OSM poi points in the loaded tiles,
 * instant and offline), and Photon (OpenStreetMap geocoder) for cities, streets and places anywhere.
 */

export type Hit =
  | { kind: 'coords' | 'place'; name: string; sub: string; lng: number; lat: number; city?: string; country?: string }
  | { kind: 'event'; name: string; sub: string; lng: number; lat: number; id: string }
  | { kind: 'city'; name: string; sub: string; lng: number; lat: number }

// Photon gives local names; the map shows Latin (name:latin), so Cyrillic (Serbian / Russian / …) is spelled in Latin too
const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ё: 'e', ж: 'ž', з: 'z', и: 'i', й: 'j', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š', щ: 'šč', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'ju', я: 'ja', і: 'i', ї: 'ji', є: 'je', ґ: 'g',
}
export const latin = (s: string) =>
  /[\u0400-\u04ff]/.test(s)
    ? s.replace(/[\u0400-\u04ff]/g, (ch) => {
        const low = ch.toLowerCase()
        const t = CYR[low] ?? ch
        return ch === low || !t ? t : t[0].toUpperCase() + t.slice(1)
      })
    : s

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

// ── coordinates ────────────────────────────────────────────────────────────────────────────────
// "44.8125, 20.4612" · "44.8125 20.4612" · "44°48'45"N 20°27'40"E" · "N 44.81 E 20.46" · "geo:44.8,20.4"
// · Google / OSM / Apple links (".../@44.81,20.46,15z", "#map=15/44.81/20.46", "?ll=44.81,20.46")
const DMS = /(-?\d+(?:[.,]\d+)?)\s*[°º˚d]\s*(?:(\d+(?:[.,]\d+)?)\s*['′’m]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:["″”]|''|s)\s*)?([NSEW])?/gi

function dmsPair(q: string): [number, number] | null {
  const parts = [...q.matchAll(DMS)]
  if (parts.length !== 2) return null
  const val = parts.map((m) => {
    const d = Math.abs(parseFloat(m[1].replace(',', '.')))
    const v = d + parseFloat((m[2] ?? '0').replace(',', '.')) / 60 + parseFloat((m[3] ?? '0').replace(',', '.')) / 3600
    const hemi = (m[4] ?? '').toUpperCase()
    const neg = m[1].startsWith('-') || hemi === 'S' || hemi === 'W'
    return { v: neg ? -v : v, lng: hemi === 'E' || hemi === 'W' }
  })
  // N/S/E/W letters can come in either order
  const [a, b] = val[0].lng && !val[1].lng ? [val[1], val[0]] : val
  return [a.v, b.v]
}

export function parseCoords(raw: string): { lat: number; lng: number } | null {
  let q = raw.trim()
  if (!q) return null
  const link = q.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ?? q.match(/[?&](?:ll|q|query|center)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i)
  const osm = q.match(/map=\d+(?:\.\d+)?\/(-?\d+\.\d+)\/(-?\d+\.\d+)/)
  let lat: number, lng: number
  if (link) [lat, lng] = [+link[1], +link[2]]
  else if (osm) [lat, lng] = [+osm[1], +osm[2]]
  else {
    q = q.replace(/^geo:/i, '').replace(/[()[\]]/g, ' ')
    const dms = /[°º˚]/.test(q) ? dmsPair(q) : null
    if (dms) [lat, lng] = dms
    else {
      // plain decimals, optional N/S/E/W letters before or after each number
      const m = q.match(/^([NS])?\s*(-?\d{1,3}(?:\.\d+)?)\s*([NS])?\s*[,;/\s]\s*([EW])?\s*(-?\d{1,3}(?:\.\d+)?)\s*([EW])?$/i)
      const flip = q.match(/^([EW])?\s*(-?\d{1,3}(?:\.\d+)?)\s*([EW])\s*[,;/\s]\s*([NS])?\s*(-?\d{1,3}(?:\.\d+)?)\s*([NS])?$/i)
      if (m) {
        // bare whole numbers ("12 5") are more likely a house number than a spot on Earth
        if (!(m[1] || m[3] || m[4] || m[6]) && !(m[2].includes('.') && m[5].includes('.'))) return null
        lat = +m[2] * (/s/i.test((m[1] ?? '') + (m[3] ?? '')) ? -1 : 1)
        lng = +m[5] * (/w/i.test((m[4] ?? '') + (m[6] ?? '')) ? -1 : 1)
        // plain "lng, lat" typed the other way round (first can't be a latitude)
        if (!m[1] && !m[3] && Math.abs(lat) > 90 && Math.abs(lng) <= 90) [lat, lng] = [lng, lat]
      } else if (flip) {
        lng = +flip[2] * (/w/i.test((flip[1] ?? '') + flip[3]) ? -1 : 1)
        lat = +flip[5] * (/s/i.test((flip[4] ?? '') + (flip[6] ?? '')) ? -1 : 1)
      } else return null
    }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng }
}

export const fmtCoords = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`

// ── businesses on the map (poi points in the tiles MapLibre already has) ─────────────────────────
const nice = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : 'Place')

export function mapPlaces(needle: string, limit = 5): Hit[] {
  const map = mapHandle.current
  if (!map || map.getZoom() < 11 || needle.length < 2) return []
  let feats
  try {
    feats = map.querySourceFeatures('omt', { sourceLayer: 'poi' })
  } catch {
    return []
  }
  const c = map.getCenter()
  const seen = new Set<string>()
  const out: (Hit & { score: number })[] = []
  for (const f of feats) {
    if (f.geometry.type !== 'Point') continue
    const p = f.properties ?? {}
    const name = String(p['name:latin'] ?? p.name ?? '')
    if (!name) continue
    const n = fold(name)
    const at = n.indexOf(needle)
    if (at < 0) continue
    const [lng, lat] = f.geometry.coordinates as [number, number]
    // the same point arrives once per tile that holds it
    const key = `${n}|${lng.toFixed(4)}|${lat.toFixed(4)}`
    if (seen.has(key)) continue
    seen.add(key)
    const d = km(c.lat, c.lng, lat, lng)
    const wordStart = at === 0 || /[\s\-'’.&(]/.test(n[at - 1])
    out.push({ kind: 'place', name, sub: nice(String(p.subclass ?? p.class ?? '')), lng, lat, score: (at === 0 ? 0 : wordStart ? 1 : 2) * 100 + d })
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit).map(({ score: _s, ...h }) => h)
}

// ── Photon (OSM geocoder): cities, streets, businesses anywhere ─────────────────────────────────
type PhotonFeature = {
  geometry: { coordinates: [number, number] }
  properties: {
    name?: string; country?: string; city?: string; district?: string; locality?: string; county?: string; state?: string
    street?: string; housenumber?: string; osm_key?: string; osm_value?: string; type?: string
  }
}
const latinProps = (p: PhotonFeature['properties']) =>
  Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' && !k.startsWith('osm_') && k !== 'type' ? latin(v) : v])) as PhotonFeature['properties']
const CITYISH = new Set(['city', 'town', 'village', 'municipality'])
const SKIP = new Set(['country', 'state', 'county', 'region', 'province', 'continent'])
const cache = new Map<string, Hit[]>()

export async function photon(needle: string, near: { lat: number; lng: number } | null, signal: AbortSignal): Promise<Hit[]> {
  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lng.toFixed(3)}&location_bias_scale=0.3&zoom=12` : ''
  const key = needle + bias
  const hit = cache.get(key)
  if (hit) return hit
  const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(needle)}&limit=10&lang=en${bias}`, { signal })
  const j: { features: PhotonFeature[] } = await r.json()
  const out: Hit[] = []
  for (const f of j.features) {
    const p = latinProps(f.properties)
    if (!p.name && !p.street) continue
    const [lng, lat] = f.geometry.coordinates
    const isCity = CITYISH.has(p.type ?? '') || (p.osm_key === 'place' && CITYISH.has(p.osm_value ?? ''))
    if (!isCity && (SKIP.has(p.type ?? '') || SKIP.has(p.osm_value ?? ''))) continue
    if (isCity) {
      out.push({ kind: 'city', name: p.name!, sub: p.country ?? '', lng, lat })
      continue
    }
    const town = p.city ?? p.locality ?? p.district ?? p.county
    const name = p.name ?? `${p.street}${p.housenumber ? ` ${p.housenumber}` : ''}`
    const what = p.osm_key === 'highway' || p.type === 'street' ? 'Street' : p.type === 'house' && !p.name ? 'Address' : nice(p.osm_value ?? '')
    out.push({ kind: 'place', name, sub: [what, town].filter(Boolean).join(' · '), lng, lat, city: town, country: p.country })
  }
  if (cache.size > 200) cache.clear()
  cache.set(key, out)
  return out
}

/** Name for a dropped coordinate pin: nearest street/place and its town. */
export async function reverse(lat: number, lng: number, signal: AbortSignal): Promise<{ label: string; city?: string; country?: string } | null> {
  const r = await fetch(`https://photon.komoot.io/reverse?lon=${lng}&lat=${lat}&lang=en&limit=1`, { signal })
  const j: { features: PhotonFeature[] } = await r.json()
  const p = j.features[0] && latinProps(j.features[0].properties)
  if (!p) return null
  const town = p.city ?? p.locality ?? p.district ?? p.county ?? (CITYISH.has(p.osm_value ?? '') ? p.name : undefined)
  const spot = p.name && p.name !== town ? p.name : p.street ? `${p.street}${p.housenumber ? ` ${p.housenumber}` : ''}` : undefined
  return { label: [spot, town ?? p.state, p.country].filter(Boolean).join(', '), city: town ?? p.state ?? p.name, country: p.country }
}
