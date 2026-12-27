import { MVTLayer } from '@deck.gl/geo-layers'
import { DataFilterExtension } from '@deck.gl/extensions'
import type { Feature } from 'geojson'

/**
 * Zoomed-out detail the basemap tiles don't carry. OpenFreeMap thins its low-zoom tiles: buildings only exist from
 * ~z14, and z12 holds ~1/8 of the cycleways (54 vs 417 in central Amsterdam). MapLibre 5.24 can't load deeper tiles
 * for a lower view (any vector `tileSize` ≠ 512 hangs the style — tested), so these deck.gl MVTLayers do it instead
 * with `zoomOffset`, parse only the one tile layer they need, and only run inside their zoom window:
 *   · bike-lo        zoom 11–13, tiles +2 (z13/z14) → full cycleway network, only while bike roads are on
 *   · buildings-lo   zoom 13–14, tiles +1 (z14)     → flat footprints until MapLibre's 3D buildings take over at 14
 * Same tiles as the basemap (no request limits on OpenFreeMap), so they come from the browser cache when you zoom in.
 */
const TILEJSON = 'https://tiles.openfreemap.org/planet'
type F = Feature

const isBike = (p: Record<string, unknown>) => !String(p.class ?? '').includes('construction') && (p.subclass === 'cycleway' || p.bicycle === 'designated')

export function lowZoomLayers({ zoom, bikes, light }: { zoom: number; bikes: boolean; light: boolean }) {
  return [
    new MVTLayer({
      id: 'buildings-lo',
      data: TILEJSON,
      visible: zoom >= 13 && zoom < 14,
      zoomOffset: 1,
      maxZoom: 14,
      binary: false,
      loadOptions: { mvt: { layers: ['building'] } },
      filled: true,
      stroked: false,
      getFillColor: light ? [211, 216, 226, 235] : [62, 66, 75, 235],
      pickable: false,
      parameters: { depthWriteEnabled: false },
    }),
    new MVTLayer({
      id: 'bike-lo',
      data: TILEJSON,
      visible: bikes && zoom >= 11 && zoom < 13,
      zoomOffset: 2,
      maxZoom: 14,
      binary: false,
      loadOptions: { mvt: { layers: ['transportation'] } },
      filled: false,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: (f: F) => (f.properties?.subclass === 'cycleway' ? 0.9 : 0.6),
      getLineColor: (f: F) => (f.properties?.subclass === 'cycleway' ? [178, 107, 255, 215] : [178, 107, 255, 135]),
      // lines only (bike squares / areas would draw as outlines)
      getFilterValue: (f: F) => (f.geometry.type.endsWith('LineString') && isBike(f.properties ?? {}) ? 1 : 0),
      filterRange: [1, 1],
      extensions: [new DataFilterExtension({ filterSize: 1 })],
      pickable: false,
      parameters: { depthWriteEnabled: false },
    }),
  ]
}
