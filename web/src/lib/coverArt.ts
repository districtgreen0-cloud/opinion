/**
 * Event cover art, drawn on a canvas so the preview, the saved cover, the ticket and the email are the same picture.
 * A cover = style × colours (+ optional photo). Photo styles (duotone, halftone, mosaic, pop, glow) restyle the
 * uploaded photo; pattern styles use its colours. Without a photo the photo styles run on a colour mesh instead.
 */

export type StyleId =
  | 'photo' | 'minimal' | 'mesh' | 'aurora' | 'grain' | 'stripes' | 'waves' | 'checker' | 'dots' | 'grid'
  | 'sunburst' | 'confetti' | 'rings' | 'hexes' | 'retro' | 'duotone' | 'halftone' | 'mosaic' | 'pop' | 'glow'

export const STYLES: { id: StyleId; label: string; photo?: boolean }[] = [
  { id: 'photo', label: 'Photo', photo: true },
  { id: 'duotone', label: 'Duotone', photo: true },
  { id: 'halftone', label: 'Halftone', photo: true },
  { id: 'pop', label: 'Pop art', photo: true },
  { id: 'mosaic', label: 'Mosaic', photo: true },
  { id: 'glow', label: 'Ambient', photo: true },
  { id: 'mesh', label: 'Mesh' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'grain', label: 'Texture' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'waves', label: 'Waves' },
  { id: 'checker', label: 'Checker' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'sunburst', label: 'Sunburst' },
  { id: 'confetti', label: 'Confetti' },
  { id: 'rings', label: 'Rings' },
  { id: 'hexes', label: 'Hexes' },
  { id: 'retro', label: 'Retro' },
]
export const styleOf = (id: string) => STYLES.find((s) => s.id === id)

/** [main, light, dark, accent] */
export type Palette = [string, string, string, string]
export const PALETTES: { id: string; label: string; c: Palette }[] = [
  { id: 'ocean', label: 'Ocean', c: ['#2f8fc6', '#f3e7c8', '#123b5c', '#8fd3ff'] },
  { id: 'solana', label: 'Solana', c: ['#9945ff', '#e9dcff', '#0b0b10', '#14f195'] },
  { id: 'cranberry', label: 'Cranberry', c: ['#e8336f', '#ffe3ec', '#4a0c26', '#ff9ab8'] },
  { id: 'sunset', label: 'Sunset', c: ['#ff7a59', '#ffe2a8', '#3b1030', '#b8336a'] },
  { id: 'lime', label: 'Lime', c: ['#b6f23a', '#f4ffd6', '#16300d', '#4f8f1f'] },
  { id: 'lilac', label: 'Lilac', c: ['#b9a4ff', '#f5f1ff', '#2e2366', '#ff9ad5'] },
  { id: 'ember', label: 'Ember', c: ['#ff5a36', '#ffd9cc', '#1a0b07', '#ffb020'] },
  { id: 'ink', label: 'Ink', c: ['#3b6fb0', '#dbe8ff', '#05080f', '#7fd1ff'] },
  { id: 'sand', label: 'Sand', c: ['#c9a27a', '#f4ede1', '#2e251d', '#7d9a6f'] },
  { id: 'mono', label: 'Mono', c: ['#6b6f79', '#f2f2f2', '#0d0d0f', '#b9bcc4'] },
]

// ── colour helpers
type RGB = [number, number, number]
const rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
const lum = (c: RGB) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255
const sat = (c: RGB) => (Math.max(...c) - Math.min(...c)) / 255
/** Rotate a colour's hue by `deg` (keeps it vivid). */
function shiftHue(c: RGB, deg: number): RGB {
  const [r, g, b] = c.map((v) => v / 255) as RGB
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  const d = mx - mn
  let h = 0
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (((h * 60 + deg) % 360) + 360) % 360
  const s = Math.max(0.55, d ? d / (1 - Math.abs(2 * l - 1)) : 0.6)
  const L = Math.min(0.62, Math.max(0.45, l))
  const C = (1 - Math.abs(2 * L - 1)) * s
  const X = C * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = L - C / 2
  const [R, G, B] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X]
  return [(R + m) * 255, (G + m) * 255, (B + m) * 255]
}
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Main colours of a picture, ordered as [main, light, dark, accent] (light/dark pushed apart so patterns read). */
export function paletteFromImage(src: CanvasImageSource): Palette {
  const s = document.createElement('canvas')
  s.width = s.height = 48
  const x = s.getContext('2d', { willReadFrequently: true })!
  x.drawImage(src, 0, 0, 48, 48)
  const d = x.getImageData(0, 0, 48, 48).data
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i]! >> 4) << 8) | ((d[i + 1]! >> 4) << 4) | (d[i + 2]! >> 4)
    const e = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 }
    e.n++
    e.r += d[i]!
    e.g += d[i + 1]!
    e.b += d[i + 2]!
    buckets.set(k, e)
  }
  const picks: RGB[] = []
  for (const e of [...buckets.values()].sort((a, b) => b.n - a.n)) {
    const c: RGB = [e.r / e.n, e.g / e.n, e.b / e.n]
    if (picks.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > 60)) picks.push(c)
    if (picks.length === 6) break
  }
  while (picks.length < 2) picks.push(picks[0] ? mix(picks[0], [255, 255, 255], 0.6) : [128, 128, 128])
  const byL = [...picks].sort((a, b) => lum(a) - lum(b))
  let dark = byL[0]!
  let light = byL[byL.length - 1]!
  if (lum(dark) > 0.25) dark = mix(dark, [0, 0, 0], 0.65)
  if (lum(light) < 0.75) light = mix(light, [255, 255, 255], 0.7)
  const mid = picks.filter((c) => c !== byL[0] && c !== byL[byL.length - 1])
  const bySat = [...(mid.length ? mid : picks)].sort((a, b) => sat(b) - sat(a))
  const main = bySat[0]!
  // accent: the colour furthest from main (favouring vivid ones); if the photo is one hue, shift main's hue instead
  const dist = (c: RGB) => Math.hypot(c[0] - main[0], c[1] - main[1], c[2] - main[2])
  const cand = picks.filter((c) => c !== main).sort((a, b) => dist(b) * (0.5 + sat(b)) - dist(a) * (0.5 + sat(a)))[0]
  const accent = cand && dist(cand) > 110 && sat(cand) > 0.3 && lum(cand) > 0.3 && lum(cand) < 0.85 ? cand : shiftHue(main, 55)
  return [hex(main), hex(light), hex(dark), hex(accent)]
}

// ── drawing helpers
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Ctx = CanvasRenderingContext2D
const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
function grain(x: Ctx, w: number, h: number, amount: number, seed: number) {
  const img = x.getImageData(0, 0, w, h)
  const d = img.data
  let s = seed | 1
  for (let i = 0; i < d.length; i += 4) {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    const n = ((s >>> 0) / 4294967296 - 0.5) * amount
    d[i] += n
    d[i + 1] += n
    d[i + 2] += n
  }
  x.putImageData(img, 0, 0)
}
function blob(x: Ctx, cx: number, cy: number, r: number, c: string, a = 1) {
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, r)
  const [R, G, B] = rgb(c)
  g.addColorStop(0, `rgba(${R},${G},${B},${a})`)
  g.addColorStop(1, `rgba(${R},${G},${B},0)`)
  x.fillStyle = g
  x.fillRect(0, 0, x.canvas.width, x.canvas.height)
}
/** Draw `src` to cover w×h (center crop). */
function coverDraw(x: Ctx, src: CanvasImageSource & { width: number; height: number }, w: number, h: number) {
  const k = Math.max(w / src.width, h / src.height)
  const dw = src.width * k
  const dh = src.height * k
  x.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh)
}
function mesh(x: Ctx, w: number, h: number, p: Palette, r: () => number) {
  x.fillStyle = p[2]
  x.fillRect(0, 0, w, h)
  const m = Math.max(w, h)
  blob(x, w * (0.15 + r() * 0.3), h * (0.1 + r() * 0.3), m * 0.75, p[0], 0.95)
  blob(x, w * (0.6 + r() * 0.35), h * (0.55 + r() * 0.4), m * 0.7, p[3], 0.9)
  blob(x, w * (0.3 + r() * 0.5), h * (0.6 + r() * 0.4), m * 0.45, p[1], 0.55)
  blob(x, w * (0.7 + r() * 0.3), h * r() * 0.3, m * 0.4, p[0], 0.6)
}
function hexPath(x: Ctx, cx: number, cy: number, s: number) {
  x.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6
    x.lineTo(cx + s * Math.cos(a), cy + s * Math.sin(a))
  }
  x.closePath()
}

/** The photo (or, without one, a colour mesh) drawn to w×h — what the photo styles restyle. */
function source(w: number, h: number, p: Palette, photo: HTMLCanvasElement | null, seed: number) {
  const c = canvas(w, h)
  const x = c.getContext('2d', { willReadFrequently: true })!
  if (photo) coverDraw(x, photo, w, h)
  else mesh(x, w, h, p, rng(seed + 7))
  return c
}

export type CoverSpec = { style: StyleId; palette: Palette; photo: HTMLCanvasElement | null; seed: number; text?: string }

/** Paint a cover into `out` at its current size. */
export function paint(out: HTMLCanvasElement, spec: CoverSpec) {
  const w = out.width
  const h = out.height
  const x = out.getContext('2d', { willReadFrequently: true })!
  const p = spec.palette
  const [main, light, dark, accent] = p
  const r = rng(spec.seed)
  const u = Math.min(w, h) / 1000 // pattern unit
  x.save()
  x.clearRect(0, 0, w, h)
  switch (spec.style) {
    case 'photo': {
      const s = source(w, h, p, spec.photo, spec.seed)
      x.drawImage(s, 0, 0)
      break
    }
    case 'minimal': {
      const g = x.createRadialGradient(w * 0.3, h * 0.2, 0, w * 0.3, h * 0.2, Math.max(w, h) * 1.1)
      g.addColorStop(0, hex(mix(rgb(light), [255, 255, 255], 0.5)))
      g.addColorStop(0.6, light)
      g.addColorStop(1, hex(mix(rgb(light), rgb(main), 0.3)))
      x.fillStyle = g
      x.fillRect(0, 0, w, h)
      grain(x, w, h, 10, spec.seed)
      break
    }
    case 'mesh':
      mesh(x, w, h, p, r)
      grain(x, w, h, 14, spec.seed)
      break
    case 'aurora': {
      x.fillStyle = dark
      x.fillRect(0, 0, w, h)
      for (let i = 0; i < 3; i++) {
        x.save()
        x.globalCompositeOperation = 'lighter'
        x.translate(w * (0.2 + r() * 0.6), h * (0.2 + i * 0.25))
        x.rotate((r() - 0.5) * 0.8)
        x.scale(1, 0.32)
        const g = x.createRadialGradient(0, 0, 0, 0, 0, w * 0.75)
        const [R, G, B] = rgb(i === 1 ? accent : main)
        g.addColorStop(0, `rgba(${R},${G},${B},.75)`)
        g.addColorStop(1, `rgba(${R},${G},${B},0)`)
        x.fillStyle = g
        x.fillRect(-w * 1.5, -h * 3, w * 3, h * 6)
        x.restore()
      }
      grain(x, w, h, 12, spec.seed)
      break
    }
    case 'grain': {
      const g = x.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, main)
      g.addColorStop(0.55, accent)
      g.addColorStop(1, dark)
      x.fillStyle = g
      x.fillRect(0, 0, w, h)
      grain(x, w, h, 70, spec.seed)
      break
    }
    case 'stripes': {
      const n = 11
      const sw = w / n
      x.fillStyle = light
      x.fillRect(0, 0, w, h)
      x.fillStyle = main
      for (let i = 0; i < n; i += 2) x.fillRect(i * sw + sw * 0.5, 0, sw, h)
      break
    }
    case 'waves': {
      const cols = [main, light, accent, dark]
      const band = 90 * u
      for (let i = -1; i * band < h + band; i++) {
        x.fillStyle = cols[((i % 4) + 4) % 4]!
        x.beginPath()
        x.moveTo(0, h)
        for (let X = 0; X <= w; X += 6) x.lineTo(X, i * band + Math.sin(X / (130 * u) + i) * 32 * u)
        x.lineTo(w, h)
        x.closePath()
        x.fill()
      }
      break
    }
    case 'checker': {
      const s = 125 * u
      x.fillStyle = light
      x.fillRect(0, 0, w, h)
      x.fillStyle = main
      for (let i = 0; i * s < w; i++) for (let j = 0; j * s < h; j++) if ((i + j) % 2) x.fillRect(i * s, j * s, s, s)
      break
    }
    case 'dots': {
      x.fillStyle = light
      x.fillRect(0, 0, w, h)
      x.fillStyle = main
      const s = 70 * u
      for (let j = 0; j * s < h + s; j++)
        for (let i = 0; i * s < w + s; i++) {
          x.beginPath()
          x.arc(i * s + (j % 2) * s * 0.5, j * s, 17 * u, 0, Math.PI * 2)
          x.fill()
        }
      break
    }
    case 'grid': {
      const g = x.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, dark)
      g.addColorStop(1, hex(mix(rgb(dark), rgb(main), 0.35)))
      x.fillStyle = g
      x.fillRect(0, 0, w, h)
      blob(x, w * 0.75, h * 0.25, Math.max(w, h) * 0.55, main, 0.55)
      x.strokeStyle = 'rgba(255,255,255,.14)'
      x.lineWidth = Math.max(1, 1.5 * u)
      const s = 50 * u
      x.beginPath()
      for (let X = 0; X < w; X += s) {
        x.moveTo(X, 0)
        x.lineTo(X, h)
      }
      for (let Y = 0; Y < h; Y += s) {
        x.moveTo(0, Y)
        x.lineTo(w, Y)
      }
      x.stroke()
      break
    }
    case 'sunburst': {
      x.fillStyle = light
      x.fillRect(0, 0, w, h)
      const n = 28
      const R = Math.hypot(w, h)
      x.fillStyle = main
      for (let i = 0; i < n; i += 2) {
        x.beginPath()
        x.moveTo(w / 2, h / 2)
        x.arc(w / 2, h / 2, R, (i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2)
        x.closePath()
        x.fill()
      }
      x.fillStyle = accent
      x.beginPath()
      x.arc(w / 2, h / 2, 160 * u, 0, Math.PI * 2)
      x.fill()
      break
    }
    case 'confetti': {
      x.fillStyle = dark
      x.fillRect(0, 0, w, h)
      const cols = [main, light, accent]
      const n = Math.round((w * h) / (1000 * 1000 * u * u) * 160)
      for (let i = 0; i < n; i++) {
        x.save()
        x.translate(r() * w, r() * h)
        x.rotate(r() * Math.PI)
        x.fillStyle = cols[i % 3]!
        const k = (10 + r() * 22) * u
        if (r() < 0.5) x.fillRect(-k, -k * 0.35, k * 2, k * 0.7)
        else {
          x.beginPath()
          x.arc(0, 0, k * 0.55, 0, Math.PI * 2)
          x.fill()
        }
        x.restore()
      }
      break
    }
    case 'rings': {
      const g = x.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, main)
      g.addColorStop(1, dark)
      x.fillStyle = g
      x.fillRect(0, 0, w, h)
      const cx = w * (0.2 + r() * 0.15)
      const cy = h * (0.45 + r() * 0.2)
      x.strokeStyle = hex(mix(rgb(light), rgb(main), 0.2))
      x.globalAlpha = 0.55
      for (let i = 1; i < 14; i++) {
        x.lineWidth = Math.max(1, 3 * u)
        x.beginPath()
        x.arc(cx, cy, i * i * 9 * u + 60 * u, 0, Math.PI * 2)
        x.stroke()
      }
      x.globalAlpha = 1
      grain(x, w, h, 12, spec.seed)
      break
    }
    case 'hexes': {
      x.fillStyle = dark
      x.fillRect(0, 0, w, h)
      const s = 46 * u
      const dx = Math.sqrt(3) * s
      const dy = 1.5 * s
      const cols = [main, accent, light]
      for (let j = -1; j * dy < h + s; j++)
        for (let i = -1; i * dx < w + dx; i++) {
          const cx = i * dx + (j % 2 ? dx / 2 : 0)
          const cy = j * dy
          const k = r()
          hexPath(x, cx, cy, s * 0.9)
          if (k < 0.35) {
            x.globalAlpha = 0.25 + r() * 0.75
            x.fillStyle = cols[Math.floor(r() * 3)]!
            x.fill()
            x.globalAlpha = 1
          } else {
            x.strokeStyle = 'rgba(255,255,255,.12)'
            x.lineWidth = Math.max(1, 2 * u)
            x.stroke()
          }
        }
      break
    }
    case 'retro': {
      const hz = h * 0.62
      const sky = x.createLinearGradient(0, 0, 0, hz)
      sky.addColorStop(0, dark)
      sky.addColorStop(1, main)
      x.fillStyle = sky
      x.fillRect(0, 0, w, hz)
      // sun with cut lines
      const sr = Math.min(w, h) * 0.26
      const sg = x.createLinearGradient(0, hz - sr * 2, 0, hz)
      sg.addColorStop(0, light)
      sg.addColorStop(1, accent)
      x.save()
      x.beginPath()
      x.arc(w / 2, hz, sr, Math.PI, 0)
      x.clip()
      x.fillStyle = sg
      x.fillRect(0, 0, w, hz)
      x.fillStyle = main
      for (let i = 0; i < 6; i++) {
        const y = hz - sr * 0.12 - i * sr * 0.14
        x.fillRect(0, y, w, (6 - i) * 2.2 * u + 2 * u)
      }
      x.restore()
      x.fillStyle = dark
      x.fillRect(0, hz, w, h - hz)
      x.strokeStyle = accent
      x.lineWidth = Math.max(1, 2.5 * u)
      x.beginPath()
      for (let i = -12; i <= 12; i++) {
        x.moveTo(w / 2 + i * 30 * u, hz)
        x.lineTo(w / 2 + i * 260 * u, h)
      }
      for (let k = 1; k < 9; k++) {
        const y = hz + (h - hz) * Math.pow(k / 8, 2)
        x.moveTo(0, y)
        x.lineTo(w, y)
      }
      x.stroke()
      break
    }
    case 'duotone':
    case 'pop':
    case 'glow':
    case 'halftone':
    case 'mosaic': {
      const s = source(w, h, p, spec.photo, spec.seed)
      const sx = s.getContext('2d', { willReadFrequently: true })!
      if (spec.style === 'glow') {
        // ambient: tiny copy scaled back up = soft blur that works in every browser
        const t = canvas(14, 14)
        t.getContext('2d')!.drawImage(s, 0, 0, 14, 14)
        x.imageSmoothingQuality = 'high'
        x.drawImage(t, -w * 0.08, -h * 0.08, w * 1.16, h * 1.16)
        const v = x.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75)
        v.addColorStop(0, 'rgba(0,0,0,0)')
        v.addColorStop(1, 'rgba(0,0,0,.45)')
        x.fillStyle = v
        x.fillRect(0, 0, w, h)
        grain(x, w, h, 16, spec.seed)
        break
      }
      if (spec.style === 'halftone' || spec.style === 'mosaic') {
        const cell = (spec.style === 'halftone' ? 22 : 56) * u
        const d = sx.getImageData(0, 0, w, h).data
        const at = (X: number, Y: number): RGB => {
          const i = (Math.min(h - 1, Math.max(0, Math.round(Y))) * w + Math.min(w - 1, Math.max(0, Math.round(X)))) * 4
          return [d[i]!, d[i + 1]!, d[i + 2]!]
        }
        if (spec.style === 'halftone') {
          x.fillStyle = light
          x.fillRect(0, 0, w, h)
          x.fillStyle = dark
          for (let Y = 0; Y < h + cell; Y += cell)
            for (let X = 0; X < w + cell; X += cell) {
              const ox = (Math.round(Y / cell) % 2) * cell * 0.5
              const L = lum(at(X + ox, Y))
              const rad = (1 - L) * cell * 0.62
              if (rad > 0.4) {
                x.beginPath()
                x.arc(X + ox, Y, rad, 0, Math.PI * 2)
                x.fill()
              }
            }
          // second, offset screen in the main colour for a printed feel
          x.globalCompositeOperation = 'multiply'
          x.fillStyle = main
          for (let Y = cell / 2; Y < h + cell; Y += cell * 1.5)
            for (let X = cell / 2; X < w + cell; X += cell * 1.5) {
              const rad = (1 - lum(at(X, Y))) * cell * 0.5
              if (rad > 0.4) {
                x.beginPath()
                x.arc(X, Y, rad, 0, Math.PI * 2)
                x.fill()
              }
            }
          x.globalCompositeOperation = 'source-over'
        } else {
          x.fillStyle = dark
          x.fillRect(0, 0, w, h)
          const gap = Math.max(1, 5 * u)
          for (let Y = 0; Y < h; Y += cell)
            for (let X = 0; X < w; X += cell) {
              x.fillStyle = hex(at(X + cell / 2, Y + cell / 2))
              x.beginPath()
              x.roundRect(X + gap / 2, Y + gap / 2, cell - gap, cell - gap, 8 * u)
              x.fill()
            }
        }
        break
      }
      // duotone / pop: per-pixel colour mapping
      const img = sx.getImageData(0, 0, w, h)
      const d = img.data
      const D = rgb(dark)
      const M = rgb(main)
      const Lt = rgb(light)
      const pal = p.map(rgb)
      // pop: posterise to the palette by brightness bands (dark → main → accent → light)
      const bands = [...pal].sort((a, b) => lum(a) - lum(b))
      let lo = 1
      let hi = 0
      for (let i = 0; i < d.length; i += 16) {
        const L = (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) / 255
        lo = Math.min(lo, L)
        hi = Math.max(hi, L)
      }
      const span = Math.max(0.05, hi - lo)
      for (let i = 0; i < d.length; i += 4) {
        const L = Math.min(1, Math.max(0, ((0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) / 255 - lo) / span))
        let c: RGB
        if (spec.style === 'duotone') c = L < 0.5 ? mix(D, M, L * 2) : mix(M, Lt, (L - 0.5) * 2)
        else c = bands[Math.min(3, Math.floor(L * 4))]!
        d[i] = c[0]
        d[i + 1] = c[1]
        d[i + 2] = c[2]
      }
      x.putImageData(img, 0, 0)
      if (spec.style === 'duotone') grain(x, w, h, 12, spec.seed)
      break
    }
  }
  x.restore()
  if (spec.text) title(x, w, h, spec.text)
}

/** Big centred title (Space Grotesk 800, uppercase), black or white depending on what's behind it. */
function title(x: Ctx, w: number, h: number, text: string) {
  const t = text.trim().toUpperCase()
  if (!t) return
  // what's behind the middle of the cover
  const probe = x.getImageData(Math.round(w * 0.2), Math.round(h * 0.35), Math.max(1, Math.round(w * 0.6)), Math.max(1, Math.round(h * 0.3))).data
  let L = 0
  let n = 0
  for (let i = 0; i < probe.length; i += 64) {
    L += (0.2126 * probe[i]! + 0.7152 * probe[i + 1]! + 0.0722 * probe[i + 2]!) / 255
    n++
  }
  const darkInk = L / Math.max(1, n) > 0.55
  const maxW = w * 0.8
  let size = Math.min(w, h) * 0.12
  const font = (s: number) => `800 ${s}px 'Space Grotesk', Inter, system-ui, sans-serif`
  let lines: string[] = []
  for (let tries = 0; tries < 8; tries++) {
    x.font = font(size)
    lines = []
    let cur = ''
    for (const word of t.split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word
      if (x.measureText(next).width <= maxW || !cur) cur = next
      else {
        lines.push(cur)
        cur = word
      }
    }
    if (cur) lines.push(cur)
    const widest = Math.max(...lines.map((l) => x.measureText(l).width))
    if (lines.length <= 4 && widest <= maxW) break
    size *= 0.86
  }
  const lh = size * 1.05
  x.textAlign = 'center'
  x.textBaseline = 'middle'
  x.fillStyle = darkInk ? '#121212' : '#ffffff'
  x.shadowColor = darkInk ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.45)'
  x.shadowBlur = size * 0.3
  const y0 = h / 2 - ((lines.length - 1) * lh) / 2
  lines.forEach((l, i) => {
    x.letterSpacing = `${size * 0.04}px`
    x.fillText(l, w / 2, y0 + i * lh)
  })
  x.shadowBlur = 0
}

/** Render to a new canvas of w×h. */
export function render(spec: CoverSpec, w: number, h: number) {
  const c = canvas(w, h)
  paint(c, spec)
  return c
}

export const toBlob = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob | null>((res) => c.toBlob(res, type, q))

/** Encode for upload: WebP where the browser can, JPEG otherwise; `jpeg` forces JPEG (email-safe). Stays under 1.15 MB. */
export async function encode(c: HTMLCanvasElement, jpeg = false): Promise<Blob> {
  if (!jpeg) {
    const webp = await toBlob(c, 'image/webp', 0.86)
    if (webp && webp.type === 'image/webp' && webp.size <= 1_150_000) return webp
  }
  for (const q of [0.88, 0.78, 0.66, 0.55]) {
    const j = await toBlob(c, 'image/jpeg', q)
    if (j && j.size <= 1_150_000) return j
  }
  throw new Error('too_large')
}

/** Which meeting service a link belongs to (for the label and icon). */
export function linkProvider(url: string): string {
  let host = ''
  try {
    host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return 'Link'
  }
  if (/(^|\.)zoom\.(us|com)$/.test(host)) return 'Zoom'
  if (host === 'meet.google.com') return 'Google Meet'
  if (/teams\.(microsoft|live)\.com$/.test(host)) return 'Microsoft Teams'
  if (/discord\.(gg|com)$/.test(host)) return 'Discord'
  if (/(youtube\.com|youtu\.be)$/.test(host)) return 'YouTube'
  if (/twitch\.tv$/.test(host)) return 'Twitch'
  if (/(x|twitter)\.com$/.test(host)) return 'X'
  if (/webex\.com$/.test(host)) return 'Webex'
  return host || 'Link'
}

// ── ticket: the body (theme) all around, the image as the main card, a glass stub with the details
export type TicketText = { title: string; when: string; where: string }

function rounded(x: Ctx, X: number, Y: number, w: number, h: number, r: number) {
  x.beginPath()
  x.roundRect(X, Y, w, h, r)
}
function fitLine(x: Ctx, text: string, maxW: number) {
  if (x.measureText(text).width <= maxW) return text
  let t = text
  while (t.length > 1 && x.measureText(t + '…').width > maxW) t = t.slice(0, -1)
  return t + '…'
}

/**
 * The whole ticket as one picture (what the email and wallet-style views show): `body` canvas fills it,
 * `image` is the main card, the stub carries title / when / where behind a perforation.
 */
export function paintTicket(out: HTMLCanvasElement, body: HTMLCanvasElement, image: HTMLCanvasElement, t: TicketText) {
  const W = out.width
  const H = out.height
  const x = out.getContext('2d')!
  const k = W / 960
  x.clearRect(0, 0, W, H)
  coverDraw(x, body, W, H)
  // main image card
  const cw = 720 * k
  const cx = (W - cw) / 2
  const cy = 96 * k
  x.save()
  x.shadowColor = 'rgba(0,0,0,.45)'
  x.shadowBlur = 50 * k
  x.shadowOffsetY = 18 * k
  rounded(x, cx, cy, cw, cw, 34 * k)
  x.fillStyle = '#000'
  x.fill()
  x.restore()
  x.save()
  rounded(x, cx, cy, cw, cw, 34 * k)
  x.clip()
  x.drawImage(image, cx, cy, cw, cw)
  x.restore()
  // glass stub
  const sy = cy + cw + 40 * k
  const sh = H - sy - 60 * k
  x.save()
  rounded(x, cx, sy, cw, sh, 30 * k)
  x.fillStyle = 'rgba(10,11,14,.8)'
  x.fill()
  x.strokeStyle = 'rgba(255,255,255,.16)'
  x.lineWidth = 2 * k
  x.stroke()
  x.restore()
  const pad = 40 * k
  x.fillStyle = 'rgba(255,255,255,.55)'
  x.font = `600 ${20 * k}px Inter, system-ui, sans-serif`
  x.textBaseline = 'alphabetic'
  x.textAlign = 'left'
  x.letterSpacing = `${5 * k}px`
  x.fillText('OPINION · TICKET', cx + pad, sy + pad + 16 * k)
  x.letterSpacing = '0px'
  x.fillStyle = '#ffffff'
  x.font = `700 ${46 * k}px 'Space Grotesk', Inter, system-ui, sans-serif`
  x.fillText(fitLine(x, t.title || 'Your event', cw - pad * 2), cx + pad, sy + pad + 78 * k)
  x.fillStyle = 'rgba(255,255,255,.78)'
  x.font = `500 ${26 * k}px Inter, system-ui, sans-serif`
  x.fillText(fitLine(x, t.when, cw - pad * 2), cx + pad, sy + pad + 126 * k)
  x.fillStyle = 'rgba(255,255,255,.55)'
  x.fillText(fitLine(x, t.where, cw - pad * 2), cx + pad, sy + pad + 166 * k)
  // perforation between card and stub
  x.strokeStyle = 'rgba(255,255,255,.35)'
  x.lineWidth = 3 * k
  x.setLineDash([10 * k, 12 * k])
  x.beginPath()
  x.moveTo(cx + 30 * k, cy + cw + 20 * k)
  x.lineTo(cx + cw - 30 * k, cy + cw + 20 * k)
  x.stroke()
  x.setLineDash([])
}
