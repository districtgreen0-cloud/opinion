import type maplibregl from 'maplibre-gl'

/**
 * Bike roads from real OpenStreetMap data (OpenFreeMap vector tiles, OpenMapTiles schema, `transportation` layer):
 *  · solid purple  = dedicated cycleways (highway=cycleway → subclass "cycleway")
 *  · dashed purple = roads / paths designated for bikes (bicycle=designated: cycle streets, shared foot-cycle paths)
 * Left out on purpose: bicycle=yes (merely allowed, almost every street), use_sidepath, no, and anything under
 * construction. Painted on-road lanes (cycleway=lane/track on a road) are not in this tile schema.
 * Verified on live tiles 2026-12-06 (Amsterdam, Belgrade): z12 tiles keep only ~1/8 of the cycleways (54 vs 417 in
 * central Amsterdam), so the layers start at z13 where the network is complete. (A tileSize-1024 "load one zoom deeper"
 * source hangs MapLibre 5.24 — tested, don't retry.)
 */
export const BIKE_LAYERS = ['bike-glow', 'bike-ways', 'bike-shared'] as const
export const BIKE_PURPLE = '#b26bff'

const cls = ['coalesce', ['get', 'class'], '']
const built = ['==', ['index-of', 'construction', cls], -1]
const cycleway = ['==', ['get', 'subclass'], 'cycleway']
const designated = ['==', ['get', 'bicycle'], 'designated']
const width = (k: number) => ['interpolate', ['linear'], ['zoom'], 11, 0.8 * k, 14, 1.2 * k, 16, 1.7 * k, 18, 2.5 * k]

export function addBikeLayers(map: maplibregl.Map, before: string | undefined, on: boolean) {
  if (map.getLayer('bike-ways')) return
  const vis = on ? 'visible' : 'none'
  const base = { type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 13 } as const // z12 tiles hold only ~1/8 of the cycleways → start at 13
  const add = (l: object) => (map as unknown as { addLayer: (l: unknown, b?: string) => void }).addLayer(l, before && map.getLayer(before) ? before : undefined)
  // soft halo so a hairline still reads on the grey map
  add({ ...base, id: 'bike-glow', filter: ['all', built, ['any', cycleway, designated]], layout: { visibility: vis, 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': BIKE_PURPLE, 'line-width': width(3.5), 'line-opacity': 0.2, 'line-blur': 2 } })
  add({ ...base, id: 'bike-ways', filter: ['all', built, cycleway], layout: { visibility: vis, 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': BIKE_PURPLE, 'line-width': width(1), 'line-opacity': 1 } })
  add({ ...base, id: 'bike-shared', filter: ['all', built, ['!', cycleway], designated], layout: { visibility: vis, 'line-join': 'round' }, paint: { 'line-color': BIKE_PURPLE, 'line-width': width(1), 'line-opacity': 0.95, 'line-dasharray': [2, 1.6] } })
}

export function setBikeVisible(map: maplibregl.Map, on: boolean) {
  for (const id of BIKE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
}
