/**
 * Generated ticket art: not the uploaded photo itself, but a decorated piece built from its colours
 * (palette pulled on the device at upload time) — a diagonal wash, soft colour blobs, a halftone dot field,
 * the OPINION rings and a little grain. Deterministic per event (seeded by its id), so it never changes.
 * Used by the ticket email, the in-app ticket and the Apple Wallet strip.
 */

/** Colours for events that use a theme instead of an uploaded cover (keep in step with web THEMES). */
export const THEME_PALETTES: Record<string, string[]> = {
  minimal: ["#f6f4ef", "#cfcbc1", "#8b8f99", "#2b2d33"],
  stripes: ["#f3e7c8", "#2f8fc6", "#123b5c", "#f7d488"],
  grid: ["#15171c", "#262a33", "#5d626d", "#9aa0ad"],
  aurora: ["#0b0b10", "#9945ff", "#14f195", "#3a1a7a"],
  mono: ["#050505", "#2b2d33", "#8b8f99", "#d8dbe2"],
  sunset: ["#ffcf70", "#ff7a59", "#b8336a", "#3b1030"],
  ink: ["#05080f", "#1f3a5f", "#0c1626", "#5b8ac7"],
  dots: ["#efeee9", "#141414", "#8b8f99", "#c9c6bd"],
};
export const DEFAULT_PALETTE = ["#0b0b10", "#9945ff", "#14f195", "#1f3a5f"];

export function parsePalette(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const ok = v.filter((c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 5).map((c) => (c as string).toLowerCase());
  return ok.length >= 2 ? ok : null;
}
export function paletteFor(palette: string | null, theme: string): string[] {
  try {
    const p = palette ? parsePalette(JSON.parse(palette)) : null;
    if (p) return p;
  } catch {
    /* fall through */
  }
  return THEME_PALETTES[theme] ?? DEFAULT_PALETTE;
}

const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lum = (c: [number, number, number]) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

// ── RGB PNG
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (...parts: Uint8Array[]) => {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const ascii = (s: string) => new TextEncoder().encode(s);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
async function pngRGB(w: number, h: number, px: Uint8Array): Promise<Uint8Array> {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(px.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  const cs = new CompressionStream("deflate");
  const wr = cs.writable.getWriter();
  wr.write(raw);
  wr.close();
  const z = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const chunk = (type: string, body: Uint8Array) => concat([u32(body.length), ascii(type), body, u32(crc32(ascii(type), body))]);
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", concat([u32(w), u32(h), new Uint8Array([8, 2, 0, 0, 0])])), chunk("IDAT", z), chunk("IEND", new Uint8Array())]);
}

/** Render the art (w × h) for a palette, seeded by `seed`. */
export async function ticketArt(palette: string[], seed: string, w = 900, h = 300): Promise<Uint8Array> {
  const r = rng(seed);
  const cols = palette.map(rgb);
  // darkest + lightest anchor the wash; the others become blobs
  const byLum = [...cols].sort((a, b) => lum(a) - lum(b));
  const dark = byLum[0]!;
  const light = byLum[byLum.length - 1]!;
  const base0 = cols[0]!;
  const base1 = cols[1] ?? dark;
  const blobs = Array.from({ length: 4 }, (_, i) => ({
    c: cols[(i + 1) % cols.length]!,
    x: (0.1 + r() * 0.8) * w,
    y: (r() * 1.2 - 0.1) * h,
    rad: (0.25 + r() * 0.35) * w,
    k: 0.55 + r() * 0.35,
  }));
  const darkBg = lum(base0) < 0.5;
  const ink = darkBg ? light : dark; // pattern colour that reads on the wash
  const ringX = w * (0.12 + r() * 0.1);
  const ringY = h * (0.5 + (r() - 0.5) * 0.3);
  const dotStep = Math.max(8, Math.round(h / 22));
  const dotFrom = w * (0.58 + r() * 0.1);
  const grainSeed = (r() * 1e9) | 0;
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 1 · diagonal wash
      const t = Math.min(1, Math.max(0, (x / w) * 0.7 + (y / h) * 0.3));
      let R = base0[0] + (base1[0] - base0[0]) * t;
      let G = base0[1] + (base1[1] - base0[1]) * t;
      let B = base0[2] + (base1[2] - base0[2]) * t;
      // 2 · soft colour blobs
      for (const b of blobs) {
        const d = Math.hypot(x - b.x, y - b.y) / b.rad;
        if (d < 1.6) {
          const a = Math.exp(-d * d * 2.2) * b.k;
          R += (b.c[0] - R) * a;
          G += (b.c[1] - G) * a;
          B += (b.c[2] - B) * a;
        }
      }
      // 3 · halftone dot field fading in from the right
      if (x > dotFrom) {
        const cx = Math.round(x / dotStep) * dotStep;
        const cy = Math.round(y / dotStep) * dotStep;
        const f = (x - dotFrom) / (w - dotFrom);
        const radius = dotStep * 0.42 * f * (0.65 + 0.35 * Math.sin(cy * 0.05 + cx * 0.01));
        if (Math.hypot(x - cx, y - cy) < radius) {
          const a = 0.32;
          R += (ink[0] - R) * a;
          G += (ink[1] - G) * a;
          B += (ink[2] - B) * a;
        }
      }
      // 4 · the OPINION rings
      const dr = Math.hypot(x - ringX, y - ringY);
      for (const rr of [h * 0.22, h * 0.34, h * 0.48, h * 0.66]) {
        const e = Math.abs(dr - rr);
        if (e < 1.6) {
          const a = (1 - e / 1.6) * 0.45;
          R += (ink[0] - R) * a;
          G += (ink[1] - G) * a;
          B += (ink[2] - B) * a;
        }
      }
      // 5 · grain: coarse 3×3 cells, light touch (keeps the PNG small enough for email)
      const n = (((Math.imul((x / 3) | 0, 73856093) ^ Math.imul((y / 3) | 0, 19349663) ^ grainSeed) >>> 0) % 9) - 4;
      const i = (y * w + x) * 3;
      px[i] = Math.max(0, Math.min(255, R + n));
      px[i + 1] = Math.max(0, Math.min(255, G + n));
      px[i + 2] = Math.max(0, Math.min(255, B + n));
    }
  }
  return pngRGB(w, h, px);
}
