import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { mapHandle } from '../map/handle'
import { applyView, CYCLE, VIEWS, type ViewId } from '../map/viewAngles'
import { Icon } from './bits'

const POS_KEY = 'opinion:viewPanelPos'
const loadPos = (): { left: number; top: number } | null => {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { left: number; top: number } | null
    return p && Number.isFinite(p.left) && Number.isFinite(p.top) ? p : null
  } catch {
    return null
  }
}
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * Map camera angles: a small cube in the map controls opens a see-through, draggable panel with 8 angles
 * (Street, TV view, Overhead, From south / north / west / east, Reverse). Press C to cycle Street → Overhead → TV.
 */
export function ViewAnglesButton({ className, iconClass }: { className: string; iconClass: string }) {
  const mapReady = useStore((s) => s.mapReady)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<ViewId | null>(null)
  const activeRef = useRef(active)
  useEffect(() => {
    activeRef.current = active
  }, [active])
  const toast = useStore((s) => s.toast)

  const go = (id: ViewId) => {
    if (applyView(id)) setActive(id)
    else toast('Map is still loading', 'violet')
  }

  // the highlight follows the camera: any drag / rotate / tilt / zoom by hand clears it
  useEffect(() => {
    const map = mapHandle.current
    if (!map) return
    const clear = (e: { originalEvent?: Event }) => e.originalEvent && setActive(null)
    const evs = ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart'] as const
    evs.forEach((n) => map.on(n, clear))
    return () => evs.forEach((n) => map.off(n, clear))
  }, [mapReady])

  // C cycles Street → Overhead → TV (anywhere on the map, not while typing)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      const next = CYCLE[(CYCLE.indexOf(activeRef.current as ViewId) + 1) % CYCLE.length]!
      if (applyView(next)) setActive(next)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        className={`${className} ${open ? '!border-[#f3c96b]/60 !text-[#f3c96b]' : ''}`}
        aria-expanded={open}
        aria-label="Camera angles"
        title="Camera angles · C"
      >
        <Icon name="views" className={iconClass} />
      </button>
      {open && createPortal(<Panel active={active} onPick={go} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function Panel({ active, onPick, onClose }: { active: ViewId | null; onPick: (id: ViewId) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(loadPos)
  const drag = useRef<{ dx: number; dy: number } | null>(null)

  // keep it on screen (rotation / resize / a saved spot from a bigger window)
  const clamp = (left: number, top: number) => {
    const el = ref.current
    const w = el?.offsetWidth ?? 300
    const h = el?.offsetHeight ?? 230
    return { left: Math.min(Math.max(8, left), window.innerWidth - w - 8), top: Math.min(Math.max(8, top), window.innerHeight - h - 8) }
  }
  useEffect(() => {
    const fit = () => setPos((p) => (p ? clamp(p.left, p.top) : p))
    fit()
    window.addEventListener('resize', fit)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const down = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return
    setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy))
  }
  const up = () => {
    if (!drag.current) return
    drag.current = null
    try {
      if (pos) localStorage.setItem(POS_KEY, JSON.stringify(pos))
    } catch {
      /* storage blocked */
    }
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Camera angles"
      className={`view-panel fixed z-[45] w-[min(292px,calc(100vw-76px))] rounded-[20px] p-2.5 pt-1.5 ${pos ? '' : 'right-[64px] bottom-[calc(var(--dock-h)+64px)] md:right-[72px] lg:bottom-[calc(var(--dock-h)+12px)]'}`}
      style={pos ? { left: pos.left, top: pos.top } : undefined}
    >
      <div className="relative">
        <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className="mx-auto flex h-6 w-24 cursor-grab touch-none items-center justify-center active:cursor-grabbing" title="Drag to move" aria-hidden>
          <span className="block h-[3px] w-8 rounded-full bg-white/30 shadow-[0_5px_0_rgba(255,255,255,.3)]" />
        </div>
        <button onClick={onClose} className="absolute -top-0.5 right-0 grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-black/40 text-white/85 hover:text-white" aria-label="Close camera angles">
          <Icon name="close" className="h-3.5 w-3.5" draw={false} />
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        {VIEWS.map((v) => {
          const on = v.id === active
          return (
            <button key={v.id} onClick={() => onPick(v.id)} title={v.hint} aria-pressed={on} className={`view-opt ${on ? 'is-on' : ''}`}>
              <Icon name={v.icon} className="h-4 w-4 shrink-0" draw={false} strokeWidth={1.6} />
              <span className="truncate">{v.label}</span>
            </button>
          )
        })}
      </div>
      <p className="mt-2 px-1 text-[11px] text-white/55">
        Press <kbd className="rounded border border-white/20 px-1 font-mono text-[10px] text-white/80">C</kbd> to cycle Street → Overhead → TV
      </p>
    </div>
  )
}
