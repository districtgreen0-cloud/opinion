import * as THREE from 'three'
import { MercatorCoordinate, type CustomLayerInterface, type Map as MLMap } from 'maplibre-gl'
import type { VEvent } from '../lib/types'
import { buildLandmarks, type LandmarkHandle } from './landmarks'
import { COLOSSEUM_EVENT, LANDMARK_EVENT } from '../data/mock'
import { buildColosseum, type ColosseumHandle } from './colosseumArt'

/**
 * Event lights, rendered with three.js inside MapLibre's GL context: a small glow on the ground per venue
 * (violet + pulse wave = live, mint + still = upcoming). Nothing rises above street level.
 * London venues get glass landmarks, Rome's Colosseum its hologram (see landmarks.ts / colosseumArt.ts).
 * Scene units are metres: x = east, y = up, z = south.
 */

const VIOLET = new THREE.Color('#b26bff')
const MINT = new THREE.Color('#3dffa8')

const beamVert = /* glsl */ `
  varying vec2 vUv;
  void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
`
const ringFrag = /* glsl */ `
  uniform vec3 uColor; uniform float uTime; uniform float uLive; uniform float uIntensity;
  varying vec2 vUv;
  void main(){
    vec2 p = vUv - 0.5; float r = length(p) * 2.0;
    float t = fract(uTime * 0.45);
    float wave = uLive * smoothstep(0.06, 0.0, abs(r - t)) * (1.0 - t);
    float core = smoothstep(0.22, 0.0, r) * 0.55;
    float rim = smoothstep(0.03, 0.0, abs(r - 0.35)) * 0.6;
    float a = (wave + core + rim) * step(r, 1.0) * uIntensity;
    gl_FragColor = vec4(uColor * a, a);
  }
`
type Beacon = {
  ev: VEvent
  group: THREE.Group
  ring: THREE.ShaderMaterial
}

export class BeaconLayer implements CustomLayerInterface {
  id = 'opinion-beacons'
  type = 'custom' as const
  renderingMode = '3d' as const

  private map!: MLMap
  private renderer!: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.Camera()
  private origin!: MercatorCoordinate
  private scale = 1
  private originMatrix = new THREE.Matrix4()
  private beacons: Beacon[] = []
  private selected: string | null = null
  private clock = new THREE.Timer()
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private pending: { center: [number, number]; events: VEvent[]; cityId: string } | null = null
  private landmarks: LandmarkHandle | null = null
  private colosseum: ColosseumHandle | null = null
  private dpr = Math.min(window.devicePixelRatio || 1, 2)

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true })
    this.renderer.autoClear = false
    if (this.pending) this.setScene(this.pending.center, this.pending.events, this.pending.cityId)
  }

  onRemove() {
    this.clear()
    this.renderer?.dispose()
  }

  /** Anchor the scene at the city center and rebuild every venue beacon. */
  /** cityId picks the city's 3D art: London → glass event landmarks, Rome → the Colosseum hologram. */
  setScene(center: [number, number], events: VEvent[], cityId = '') {
    const landmarks = cityId === 'ldn' && Object.keys(LANDMARK_EVENT).length > 0
    this.pending = { center, events, cityId }
    if (!this.renderer) return
    this.clear()
    this.origin = MercatorCoordinate.fromLngLat(center, 0)
    this.scale = this.origin.meterInMercatorCoordinateUnits()
    this.originMatrix = new THREE.Matrix4()
      .makeTranslation(this.origin.x, this.origin.y, this.origin.z ?? 0)
      .scale(new THREE.Vector3(this.scale, -this.scale, this.scale))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    // venues with a real 3D landmark get the glass building instead of a generic beacon
    const rome = cityId === 'rom'
    for (const ev of events) if (!(landmarks && LANDMARK_EVENT[ev.id]) && !(rome && ev.id === COLOSSEUM_EVENT)) this.beacons.push(this.makeBeacon(ev))
    if (landmarks) {
      this.landmarks = buildLandmarks((ll) => this.toLocal(ll), this.dpr)
      this.scene.add(this.landmarks.group)
    }
    if (rome) {
      this.colosseum = buildColosseum((ll) => this.toLocal(ll), this.dpr)
      this.scene.add(this.colosseum.group)
    }
    this.applyTheme()
    this.map.triggerRepaint()
  }

  /** Light theme: additive glow vanishes on a white map, so glass + beams switch to normal blending (and back). */
  private light = false
  setTheme(ui: 'dark' | 'light') {
    this.light = ui === 'light'
    this.applyTheme()
    this.map?.triggerRepaint()
  }
  private applyTheme() {
    this.scene.traverse((o) => {
      const mats = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
      for (const m of mats ? (Array.isArray(mats) ? mats : [mats]) : []) {
        if (m.userData.glow === undefined) m.userData.glow = m.blending === THREE.AdditiveBlending
        if (!m.userData.glow) continue
        const want = this.light ? THREE.NormalBlending : THREE.AdditiveBlending
        if (m.blending !== want) {
          m.blending = want
          m.needsUpdate = true
        }
      }
    })
  }

  setSelected(id: string | null) {
    this.selected = id
    this.landmarks?.focus(id ? (LANDMARK_EVENT[id] ?? null) : null)
    this.colosseum?.focus(id === COLOSSEUM_EVENT)
    this.map?.triggerRepaint()
  }

  private toLocal([lng, lat]: [number, number]): [number, number] {
    const m = MercatorCoordinate.fromLngLat({ lng, lat }, 0)
    return [(m.x - this.origin.x) / this.scale, (m.y - this.origin.y) / this.scale]
  }

  private makeBeacon(ev: VEvent): Beacon {
    const live = ev.status === 'live'
    const group = new THREE.Group()
    const [x, z] = this.toLocal([ev.lng, ev.lat])
    group.position.set(x, 0, z)

    const ring = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: ringFrag,
      uniforms: { uColor: { value: live ? VIOLET : MINT }, uTime: { value: Math.random() * 3 }, uLive: { value: live ? 1 : 0 }, uIntensity: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const size = live ? 90 : 64 // metres across: about one or two hexes
    const ringMesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), ring)
    ringMesh.rotation.x = -Math.PI / 2
    ringMesh.position.y = 0.5
    group.add(ringMesh)
    group.traverse((o) => (o.frustumCulled = false))
    this.scene.add(group)
    return { ev, group, ring }
  }

  private clear() {
    if (this.landmarks) {
      this.scene.remove(this.landmarks.group)
      this.landmarks.dispose()
      this.landmarks = null
    }
    if (this.colosseum) {
      this.scene.remove(this.colosseum.group)
      this.colosseum.dispose()
      this.colosseum = null
    }
    for (const b of this.beacons) {
      this.scene.remove(b.group)
      b.group.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
        else mat?.dispose()
      })
    }
    this.beacons = []
  }

  render(
    _gl: WebGLRenderingContext | WebGL2RenderingContext,
    opts: { modelViewProjectionMatrix: ArrayLike<number>; defaultProjectionData?: { mainMatrix: ArrayLike<number> } } | ArrayLike<number>,
  ) {
    if (!this.origin || this.map.getZoom() < 10) return // city-scale art: nothing to draw from space
    this.clock.update()
    const t = this.reduced ? 0 : this.clock.getElapsed()
    // MapLibre 5: mainMatrix maps mercator [0..1] → clip space (modelViewProjectionMatrix is in world pixels)
    const mvp = 'modelViewProjectionMatrix' in opts ? (opts.defaultProjectionData?.mainMatrix ?? opts.modelViewProjectionMatrix) : opts

    for (const b of this.beacons) {
      const sel = this.selected === b.ev.id
      b.ring.uniforms.uTime.value = t
      b.ring.uniforms.uIntensity.value = sel ? 2.4 : 1.7
      b.group.scale.setScalar(sel ? 1.2 : 1)
    }
    this.landmarks?.tick(t)
    this.colosseum?.tick(t)

    this.camera.projectionMatrix = new THREE.Matrix4().fromArray(Array.from(mvp)).multiply(this.originMatrix)
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert()
    this.renderer.resetState()
    this.renderer.render(this.scene, this.camera)
    if (!this.reduced) this.map.triggerRepaint()
  }
}
