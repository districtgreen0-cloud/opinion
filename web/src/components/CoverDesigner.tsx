import { useEffect, useRef, useState } from 'react'
import { PALETTES, STYLES, paint, paletteFromImage, styleOf, type CoverSpec, type Palette, type StyleId } from '../lib/coverArt'
import { Icon } from './bits'

/** The ticket's main image: an uploaded photo (as is or restyled) or a theme, title optional. */
export type Cover = { style: StyleId; palId: string; photo: HTMLCanvasElement | null; photoPal: Palette | null; seed: number; text: boolean }
/** The ticket's body: the theme all around the image. `match` = same colours as the image. */
export type Body = { style: StyleId; palId: string; seed: number }
export type Design = { image: Cover; body: Body }

export const newDesign = (): Design => ({
  image: { style: 'stripes', palId: 'ocean', photo: null, photoPal: null, seed: (Math.random() * 1e9) | 0, text: true },
  body: { style: 'glow', palId: 'match', seed: (Math.random() * 1e9) | 0 },
})
const presetPal = (id: string) => (PALETTES.find((p) => p.id === id) ?? PALETTES[0]!).c
export const paletteOfCover = (c: Cover): Palette => (c.palId === 'photo' && c.photoPal ? c.photoPal : presetPal(c.palId))
const paletteOfBody = (d: Design): Palette =>
  d.body.palId === 'match' ? paletteOfCover(d.image) : d.body.palId === 'photo' && d.image.photoPal ? d.image.photoPal : presetPal(d.body.palId)

/** What gets painted for the image. The title is baked in when "Title on image" is on. */
export const specOf = (c: Cover, title: string, withText = true): CoverSpec => ({
  style: c.style,
  palette: paletteOfCover(c),
  photo: c.photo,
  seed: c.seed,
  text: withText && c.text ? title.trim() || 'You are invited' : undefined,
})
/** The body: same painter; photo styles (Ambient, Duotone…) use the image's photo, so it can wrap the ticket. */
export const bodySpecOf = (d: Design): CoverSpec => ({ style: d.body.style, palette: paletteOfBody(d), photo: d.image.photo, seed: d.body.seed })

/** Decode any photo the browser can show (incl. iPhone HEIC in Safari) into a canvas ≤ 1600 px. */
async function decodePhoto(file: File): Promise<HTMLCanvasElement> {
  let img: CanvasImageSource & { width: number; height: number }
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions)
  } catch {
    const url = URL.createObjectURL(file)
    const el = new Image()
    el.src = url
    await el.decode()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
    img = el as HTMLImageElement & { width: number; height: number }
  }
  const w = 'naturalWidth' in img ? (img as HTMLImageElement).naturalWidth : img.width
  const h = 'naturalHeight' in img ? (img as HTMLImageElement).naturalHeight : img.height
  const k = Math.min(1, 1600 / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k))
  c.height = Math.max(1, Math.round(h * k))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c
}

let fontReady: Promise<unknown> | null = null
export const loadFont = () => (fontReady ??= document.fonts?.load("800 60px 'Space Grotesk'").catch(() => null) ?? Promise.resolve())

/** A canvas that repaints when the spec changes (one paint per frame at most). */
function Art({ spec, w, h = w, className }: { spec: CoverSpec; w: number; h?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [fonts, setFonts] = useState(0)
  useEffect(() => {
    if (spec.text) loadFont().then(() => setFonts(1))
  }, [spec.text])
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const id = requestAnimationFrame(() => paint(c, spec))
    return () => cancelAnimationFrame(id)
  }, [spec.style, spec.palette, spec.photo, spec.seed, spec.text, fonts, w, h]) // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} width={w} height={h} className={className} aria-hidden />
}

type Tab = 'image' | 'body'

/**
 * Ticket designer: a live ticket preview (body all around, image as the main card, the stub with the details)
 * and a picker with two tabs — Image (upload or theme) and Body (theme around it). Everything updates live.
 */
export default function CoverDesigner({ value, onChange, title, when, where, onError }: { value: Design; onChange: (d: Design) => void; title: string; when: string; where: string; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('image')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const img = value.image
  const setImg = (p: Partial<Cover>) => onChange({ ...value, image: { ...img, ...p } })
  const setBody = (p: Partial<Body>) => onChange({ ...value, body: { ...value.body, ...p } })
  const spec = specOf(img, title)
  const body = bodySpecOf(value)

  const pick = async (f: File | undefined) => {
    if (!f) return
    setLoading(true)
    try {
      const photo = await decodePhoto(f)
      onChange({ ...value, image: { ...img, photo, photoPal: paletteFromImage(photo), palId: 'photo', style: 'photo', text: false } })
      setTab('image')
      setOpen(true)
    } catch {
      onError("Couldn't read that photo. Try a JPG, PNG or HEIC.")
    } finally {
      setLoading(false)
    }
  }
  const rnd = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)]!
  const shuffle = () => {
    const seed = () => (Math.random() * 1e9) | 0
    const pals = PALETTES.map((p) => p.id)
    if (tab === 'body') return setBody({ style: rnd(STYLES.filter((s) => s.id !== 'photo' && s.id !== value.body.style)).id, palId: rnd(['match', ...pals]), seed: seed() })
    const styles = STYLES.filter((s) => s.id !== img.style && (img.photo || s.id !== 'photo'))
    setImg({ style: rnd(styles).id, palId: rnd(img.photo ? ['photo', ...pals] : pals), seed: seed() })
  }

  const label = (s: StyleId, pal: string) => `${styleOf(s)?.label ?? ''} · ${pal === 'photo' ? 'from photo' : pal === 'match' ? 'matches image' : (PALETTES.find((p) => p.id === pal)?.label ?? '')}`
  const cur = tab === 'image' ? { style: img.style, palId: img.palId } : value.body
  const styles = tab === 'image' ? (img.photo ? STYLES : STYLES.filter((s) => s.id !== 'photo')) : STYLES.filter((s) => s.id !== 'photo')
  const thumbSpec = (s: StyleId): CoverSpec => (tab === 'image' ? { ...spec, style: s, text: undefined } : { ...body, style: s })
  const setStyle = (s: StyleId) => (tab === 'image' ? setImg({ style: s }) : setBody({ style: s }))
  const setPal = (p: string) => (tab === 'image' ? setImg({ palId: p }) : setBody({ palId: p }))
  const ring = (on: boolean) => (on ? 'ring-2 ring-white ring-offset-2 ring-offset-black' : 'ring-1 ring-white/20')

  return (
    <div>
      {/* live ticket */}
      <div className="relative mx-auto w-full max-w-[380px] overflow-hidden rounded-[26px] shadow-[0_20px_60px_rgba(0,0,0,.45)]">
        <Art spec={body} w={380} h={475} className="absolute inset-0 h-full w-full" />
        <div className="relative px-[9%] pt-[7%] pb-[6%]">
          <div className="relative aspect-square w-full overflow-hidden rounded-[18px] shadow-[0_14px_36px_rgba(0,0,0,.45)]">
            <Art spec={spec} w={600} className="h-full w-full" />
            <button onClick={() => file.current?.click()} className="absolute right-2.5 bottom-2.5 grid h-10 w-10 place-items-center rounded-full border-2 border-white bg-black text-white shadow-lg" aria-label="Upload an image" title="Upload an image">
              {loading ? '…' : <Icon name="image" className="h-[18px] w-[18px]" strokeWidth={1.7} />}
            </button>
          </div>
          <div className="mx-3 my-2.5 border-t-2 border-dashed border-white/35" aria-hidden />
          <div className="rounded-[16px] border border-white/15 bg-[rgba(10,11,14,.8)] px-4 py-3">
            <div className="text-[9.5px] font-semibold tracking-[0.25em] text-white/55">OPINION · TICKET</div>
            <div className="font-display mt-1 truncate text-[19px] leading-tight font-bold text-white">{title.trim() || 'Your event'}</div>
            <div className="mt-0.5 truncate text-[11.5px] text-white/75">{when}</div>
            <div className="truncate text-[11.5px] text-white/50">{where}</div>
          </div>
        </div>
        <input ref={file} type="file" accept="image/*,.heic,.heif" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
      </div>

      {/* Image / Body tabs + current choice + shuffle */}
      <div className="mx-auto mt-3 flex max-w-[380px] rounded-full border border-white/10 bg-white/[.04] p-1" role="tablist" aria-label="Ticket part">
        {(
          [
            ['image', 'Image'],
            ['body', 'Body'],
          ] as const
        ).map(([id, l]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id)
              setOpen(true)
            }}
            className={`flex-1 rounded-full py-1.5 text-[13px] font-medium transition ${tab === id ? 'bg-white text-black' : 'text-white/70 hover:text-white'}`}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="mx-auto mt-2 flex max-w-[380px] gap-2">
        <button onClick={() => setOpen((o) => !o)} className="ce-card flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left" aria-expanded={open}>
          {tab === 'image' ? <Art spec={{ ...spec, text: undefined }} w={96} className="h-9 w-12 shrink-0 rounded-md ring-1 ring-white/15" /> : <Art spec={body} w={96} className="h-9 w-12 shrink-0 rounded-md ring-1 ring-white/15" />}
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] text-fog">{tab === 'image' ? 'Ticket image' : 'Ticket body'}</span>
            <span className="block truncate text-[14px] font-semibold text-white">{label(cur.style, cur.palId)}</span>
          </span>
          <Icon name="chevronDown" className={`h-4 w-4 text-fog transition ${open ? 'rotate-180' : ''}`} />
        </button>
        <button onClick={shuffle} className="ce-card grid w-14 place-items-center text-white" aria-label={`Shuffle ${tab}`} title={`Shuffle ${tab}`}>
          <Icon name="shuffle" className="h-5 w-5" />
        </button>
      </div>

      {open && (
        <div className="ce-card mx-auto mt-2 max-w-[380px] p-3">
          <div className="grid grid-cols-4 gap-2" role="listbox" aria-label={tab === 'image' ? 'Image style' : 'Body style'}>
            {styles.map((s) => {
              const on = s.id === cur.style
              return (
                <button key={s.id} role="option" aria-selected={on} onClick={() => setStyle(s.id)} className="group text-center">
                  <Art spec={thumbSpec(s.id)} w={120} className={`aspect-square w-full rounded-xl transition ${on ? 'ring-2 ring-white' : 'ring-1 ring-white/10 group-hover:ring-white/40'}`} />
                  <span className={`mt-1 block truncate text-[10.5px] ${on ? 'text-white' : 'text-fog'}`}>{s.label}</span>
                </button>
              )
            })}
          </div>

          <div className="mt-3 mb-1.5 text-[11px] text-fog">Colour</div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
            {tab === 'body' && (
              <button role="radio" aria-checked={cur.palId === 'match'} onClick={() => setPal('match')} title="Match the image" className={`grid h-7 place-items-center rounded-full px-2.5 text-[11px] text-white ${ring(cur.palId === 'match')}`} style={{ background: `linear-gradient(135deg, ${paletteOfCover(img)[0]}, ${paletteOfCover(img)[2]})` }}>
                Match
              </button>
            )}
            {img.photoPal && (
              <button role="radio" aria-checked={cur.palId === 'photo'} onClick={() => setPal('photo')} title="From your photo" className={`grid h-7 w-7 place-items-center overflow-hidden rounded-full ${ring(cur.palId === 'photo')}`} style={{ background: `conic-gradient(${img.photoPal.join(',')},${img.photoPal[0]})` }}>
                <Icon name="image" className="h-3 w-3 text-white mix-blend-difference" draw={false} />
              </button>
            )}
            {PALETTES.map((p) => (
              <button key={p.id} role="radio" aria-checked={cur.palId === p.id} aria-label={p.label} title={p.label} onClick={() => setPal(p.id)} className={`h-7 w-7 rounded-full ${ring(cur.palId === p.id)}`} style={{ background: `linear-gradient(135deg, ${p.c[0]} 0 50%, ${p.c[1]} 50% 100%)` }} />
            ))}
          </div>

          {tab === 'image' ? (
            <>
              <div className="mt-3 flex items-center gap-2 border-t border-white/[.07] pt-3">
                <span className="flex-1 text-[13px] text-white">Title on image</span>
                <button role="switch" aria-checked={img.text} aria-label="Title on image" onClick={() => setImg({ text: !img.text })} className={`relative h-6 w-10 rounded-full transition ${img.text ? 'bg-[#14f195]' : 'bg-white/15'}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${img.text ? 'left-[18px]' : 'left-0.5'}`} />
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button className="chip" onClick={() => file.current?.click()}><Icon name="image" className="h-3.5 w-3.5" />{img.photo ? 'Change image' : 'Upload image'}</button>
                {img.photo && (
                  <button className="chip" onClick={() => setImg({ photo: null, photoPal: null, palId: img.palId === 'photo' ? 'ocean' : img.palId, style: img.style === 'photo' ? 'stripes' : img.style })}>
                    <Icon name="trash" className="h-3.5 w-3.5" />Remove image
                  </button>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-fog">{img.photo ? 'Keep your photo or pick a style to restyle it.' : 'Upload your own image, or use a theme as the image.'}</p>
            </>
          ) : (
            <p className="mt-3 border-t border-white/[.07] pt-2.5 text-[11px] leading-snug text-fog">
              The body wraps the ticket around the image.{img.photo ? ' Ambient, Duotone, Halftone, Pop art and Mosaic use your photo.' : ''} Guests get this exact ticket in the app and in their email.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
