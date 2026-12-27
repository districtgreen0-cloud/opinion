import { mapHandle } from './handle'
import { useStore } from '../store'
import { cellCenter } from '../lib/h3'

/**
 * Camera angles for the city map, after snookersim.com's camera panel: fixed poses around the spot you're looking at
 * (the selected hex, else the map centre), each reached by one 700 ms glide with smoothstep easing (3t² − 2t³).
 * Like their orbit mode, the target slides straight while the camera swings around it: MapLibre's easeTo
 * interpolates centre, zoom, pitch and bearing (shortest way round) together, which is the same move.
 */
export type ViewId = 'street' | 'tv' | 'overhead' | 'south' | 'north' | 'west' | 'east' | 'reverse'

export const VIEWS: { id: ViewId; label: string; icon: string; hint: string }[] = [
  { id: 'street', label: 'Street', icon: 'vAim', hint: 'Low, eye level, looking ahead' },
  { id: 'tv', label: 'TV view', icon: 'vTv', hint: 'Classic broadcast angle' },
  { id: 'overhead', label: 'Overhead', icon: 'vTop', hint: 'Straight down, north up' },
  { id: 'south', label: 'South', icon: 'vSouth', hint: 'Camera south, looking north' },
  { id: 'north', label: 'North', icon: 'vNorth', hint: 'Camera north, looking south' },
  { id: 'west', label: 'West', icon: 'vWest', hint: 'Camera west, looking east' },
  { id: 'east', label: 'East', icon: 'vEast', hint: 'Camera east, looking west' },
  { id: 'reverse', label: 'Reverse', icon: 'vReverse', hint: 'Turn around 180°' },
]

/** C cycles Street → Overhead → TV (same order as the snooker game). */
export const CYCLE: ViewId[] = ['street', 'overhead', 'tv']

export const GLIDE_MS = 700
export const smoothstep = (t: number) => t * t * (3 - 2 * t)

type Pose = { pitch: number; bearing: number; zoom: number }
function poseFor(id: ViewId, cur: Pose): Pose {
  switch (id) {
    case 'street':
      return { pitch: 76, bearing: cur.bearing, zoom: 18.2 }
    case 'tv':
      return { pitch: 55, bearing: cur.bearing, zoom: 16.3 }
    case 'overhead':
      return { pitch: 0, bearing: 0, zoom: 16 }
    case 'south':
      return { pitch: 62, bearing: 0, zoom: 16.6 }
    case 'north':
      return { pitch: 62, bearing: 180, zoom: 16.6 }
    case 'west':
      return { pitch: 62, bearing: 90, zoom: 16.6 }
    case 'east':
      return { pitch: 62, bearing: -90, zoom: 16.6 }
    case 'reverse':
      return { pitch: cur.pitch, bearing: cur.bearing + 180, zoom: cur.zoom }
  }
}

/** Glide the camera to a view (from the world view too: a longer arc down to the spot in the middle). Returns false when there's no map. */
export function applyView(id: ViewId): boolean {
  const map = mapHandle.current
  if (!map) return false
  const sel = useStore.getState().selectedCell
  const c = map.getCenter()
  const [lng, lat] = sel ? cellCenter(sel) : [c.lng, c.lat]
  const p = poseFor(id, { pitch: map.getPitch(), bearing: map.getBearing(), zoom: map.getZoom() })
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  map.stop()
  if (map.getZoom() < 10) {
    // from space: one cinematic arc, not a 700 ms snap across 14 zoom levels
    map.flyTo({ center: [lng, lat], zoom: p.zoom, pitch: p.pitch, bearing: p.bearing, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: still ? 0 : 3200, curve: 1.5, essential: true })
    return true
  }
  map.easeTo({
    center: [lng, lat],
    zoom: p.zoom,
    pitch: p.pitch,
    bearing: p.bearing,
    duration: still ? 0 : GLIDE_MS,
    easing: smoothstep,
    essential: true,
  })
  return true
}
