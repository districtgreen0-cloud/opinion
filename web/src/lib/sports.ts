import { useEffect, useState } from 'react'
import type { City, Game } from './types'

/**
 * Sports venues: real OSM stadiums / arenas / courts (scripts/fetch_sports.py), fixtures from /api/feeds/sports.
 * Kind ids match KINDS in the fetch script.
 */
export const KINDS = ['stadium', 'arena', 'centre', 'soccer', 'tennis', 'basketball', 'baseball', 'field', 'swim', 'ice', 'other'] as const
export type Kind = (typeof KINDS)[number]

export type Major = { n: string; a?: string[]; k: number; s: number; p: [number, number]; c?: number; r?: [number, number][] }
export type Pitch = [number, number, number] // lng, lat, kind

export const KIND_LABEL: Record<Kind, string> = {
  stadium: 'Stadium',
  arena: 'Arena',
  centre: 'Sports centre',
  soccer: 'Football pitch',
  tennis: 'Tennis court',
  basketball: 'Basketball court',
  baseball: 'Baseball field',
  field: 'Rugby · cricket · NFL field',
  swim: 'Pool',
  ice: 'Ice rink',
  other: 'Pitch',
}

// pitch-level colours (stadiums take their sport's colour)
export const KIND_RGB: Record<Kind, [number, number, number]> = {
  stadium: [255, 176, 32],
  arena: [255, 120, 60],
  centre: [0, 194, 255],
  soccer: [20, 241, 149],
  tennis: [214, 255, 58],
  basketball: [255, 138, 31],
  baseball: [255, 92, 120],
  field: [255, 210, 110],
  swim: [90, 170, 255],
  ice: [170, 230, 255],
  other: [178, 107, 255],
}
export const kindOfId = (i: number): Kind => KINDS[i] ?? 'other'
/** stadium/arena tint: by its main sport when OSM knows it */
export const majorRgb = (m: Major): [number, number, number] => (m.s !== 10 ? KIND_RGB[kindOfId(m.s)] : KIND_RGB[kindOfId(m.k)])

export const SPORT_EMOJI: Record<Game['sport'], string> = { soccer: '⚽', basketball: '🏀', football: '🏈', baseball: '⚾', hockey: '🏒', rugby: '🏉', tennis: '🎾', other: '🏟️' }

let MAJORS: Record<string, Major[]> | null = null
let majorsP: Promise<Record<string, Major[]>> | null = null
/** Stadiums / arenas per city (244 KB): fetched once, after the first paint. */
export function loadMajors(): Promise<Record<string, Major[]>> {
  majorsP ??= import('../data/sport-majors.json').then((m) => (MAJORS = (m.default as unknown as { cities: Record<string, Major[]> }).cities))
  return majorsP
}
/** Synchronous view of the venues: empty until loadMajors() resolves. */
export const cityMajors = (id: City['id']): Major[] => MAJORS?.[id] ?? []
/** React: the city's venues, re-rendering once they arrive. */
export function useMajors(id: City['id']): Major[] {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!MAJORS) loadMajors().then(() => bump((v) => v + 1), () => {})
  }, [])
  return cityMajors(id)
}

let pitchesP: Promise<Record<string, Pitch[]>> | null = null
/** ~100–300 KB per city of courts — loaded only when the Sports tab first opens */
export function loadPitches(): Promise<Record<string, Pitch[]>> {
  pitchesP ??= import('../data/sport-pitches.json').then((m) => (m.default as unknown as { cities: Record<string, Pitch[]> }).cities)
  return pitchesP
}

// ── map stickers in the app's line-icon style: dark glass disc, thin white glyph (same 24-grid shapes and 1.5
//    stroke as components/Icon.tsx), a small dot in the sport's colour. SVG data URLs for deck.gl's IconLayer.
const shapeSvg = (code: string) =>
  code
    .split('|')
    .map((s) => {
      const n = (t: string) => t.slice(2).split(',').map(Number)
      if (s.startsWith('c:')) {
        const [cx, cy, r] = n(s)
        return `<circle cx="${cx}" cy="${cy}" r="${r}"/>`
      }
      if (s.startsWith('e:')) {
        const [cx, cy, rx, ry] = n(s)
        return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`
      }
      if (s.startsWith('r:')) {
        const [x, y, w, h, rx] = n(s)
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx ?? 0}"/>`
      }
      return `<path d="${s}"/>`
    })
    .join('')
const svg = (glyph: string, dot: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2d34" stop-opacity=".92"/><stop offset="1" stop-color="#0c0d10" stop-opacity=".92"/></linearGradient></defs>` +
      `<circle cx="32" cy="32" r="28.5" fill="url(#g)" stroke="rgba(255,255,255,.26)" stroke-width="1.5"/>` +
      `<path d="M12 26a21 21 0 0 1 40 0" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="1.5" stroke-linecap="round"/>` +
      `<g transform="translate(13 13) scale(1.583)" fill="none" stroke="#f4f5f7" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${shapeSvg(glyph)}</g>` +
      `<circle cx="49" cy="15" r="5.5" fill="${dot}" stroke="#0c0d10" stroke-width="2"/>` +
      `</svg>`,
  )
const hex = (k: Kind) => '#' + KIND_RGB[k].map((v) => v.toString(16).padStart(2, '0')).join('')
/** 24-grid glyphs, drawn like the rest of the app's icons */
const BODIES: Partial<Record<Kind, string>> = {
  soccer: 'c:12,12,7.5|M12 8.6l2.6 1.9-1 3h-3.2l-1-3z|M12 4.5v4.1|M14.6 10.5l3.6-1.2|M13.6 13.5l2.2 3.3|M10.4 13.5l-2.2 3.3|M9.4 10.5L5.8 9.3',
  tennis: 'c:12,12,7.5|M6.8 6.6c2.4 2.9 2.4 7.9 0 10.8|M17.2 6.6c-2.4 2.9-2.4 7.9 0 10.8',
  basketball: 'c:12,12,7.5|M4.5 12h15|M12 4.5v15|M7 6.4c2 2.6 2 8.6 0 11.2|M17 6.4c-2 2.6-2 8.6 0 11.2',
  baseball: 'c:12,12,7.5|M8.3 5.6c1.8 3.6 1.8 9.2 0 12.8|M15.7 5.6c-1.8 3.6-1.8 9.2 0 12.8',
  field: 'M5.6 18.4c-1.6-4.7 8.1-14.4 12.8-12.8 1.6 4.7-8.1 14.4-12.8 12.8z|M10 14l4-4|M10.6 11.4l2 2|M11.4 10.6l2 2',
  swim: 'c:15.5,6.5,1.8|M6 12.5l4-3.5 3.5 2.5|M3.5 16c1.4-1.2 2.9-1.2 4.3 0s2.9 1.2 4.3 0 2.9-1.2 4.3 0 2.9 1.2 4.1 0|M3.5 19.5c1.4-1.2 2.9-1.2 4.3 0s2.9 1.2 4.3 0 2.9-1.2 4.3 0 2.9 1.2 4.1 0',
  ice: 'M8.5 4l4.2 12.2c.4 1.1 1.3 1.8 2.5 1.8h4.3|M4.5 20.5h15|e:7.5,18,2.2,1',
  other: 'r:4.5,7,15,10,2|M12 7v10|c:12,12,2.2',
  stadium: 'e:12,10,8.5,3.5|M3.5 10v5c0 1.9 3.8 3.5 8.5 3.5s8.5-1.6 8.5-3.5v-5|M12 18.5v-4.3|M7 17.8v-3.9|M17 17.8v-3.9',
  arena: 'M3.5 18.5V12c0-3.9 3.8-6.5 8.5-6.5s8.5 2.6 8.5 6.5v6.5z|M3.5 14h17|M8.5 18.5V14|M15.5 18.5V14',
  centre: 'M4 19.5V10l8-4.5 8 4.5v9.5z|M9.5 19.5v-5h5v5',
}
/** Courts / pitches: a smaller, quieter chip — rounded-square glass, glyph in the sport's colour (no dot). */
const chip = (glyph: string, color: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2d34" stop-opacity=".9"/><stop offset="1" stop-color="#0c0d10" stop-opacity=".9"/></linearGradient></defs>` +
      `<rect x="5" y="5" width="54" height="54" rx="17" fill="url(#g)" stroke="${color}" stroke-opacity=".55" stroke-width="2"/>` +
      `<g transform="translate(12 12) scale(1.667)" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${shapeSvg(glyph)}</g>` +
      `</svg>`,
  )
export const pitchIconFor = (k: Kind) => ({ url: chip(BODIES[k] ?? BODIES.other!, hex(k)), width: 64, height: 64, id: 'pc-' + k, mask: false })
export const iconFor = (k: Kind) => ({ url: svg(BODIES[k] ?? BODIES.other!, hex(k)), width: 64, height: 64, id: 'sp2-' + k, mask: false })

const DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const HM = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
/** "LIVE · 67'" · "FT 2–1" · "Sat 15:00" — in the viewer's own time zone */
export function gameWhen(g: Game): string {
  if (g.state === 'live') return `LIVE${g.detail ? ' · ' + g.detail : ''}`
  if (g.state === 'post') return g.detail || 'FT'
  const d = new Date(g.startsAt)
  const today = new Date().toDateString() === d.toDateString()
  return `${today ? 'Today' : DAY.format(d)} ${HM.format(d)}`
}
export const SPORTS_ATTRIBUTION = 'Venues © OpenStreetMap · fixtures ESPN / TheSportsDB'
