import { useEffect, useState } from 'react'

/**
 * OPINION line icons: thin white strokes on black, drawn on a 24 grid. Each stroke has pathLength=1 so the icon can
 * draw itself in when it appears and redraw on hover, while the whole glyph does a small move of its own
 * (tilt, swing, spin, bob, pop…). Styles live in index.css (.ic, .ic-draw, .m-*). Reduced motion → static.
 *
 * Shape codes, joined with "|":  plain = path d · c:cx,cy,r · r:x,y,w,h,rx · e:cx,cy,rx,ry · p:points
 */
type Motion = 'tilt' | 'swing' | 'spin' | 'bob' | 'drop' | 'nudge' | 'pop' | 'beat' | 'scan' | 'none'
const I: Record<string, [string, Motion]> = {
  // dock + map
  explore: ['M12 2.5l2.7 6.8 6.8 2.7-6.8 2.7L12 21.5l-2.7-6.8L2.5 12l6.8-2.7z', 'spin'],
  events: ['r:3.5,5,17,15.5,2.5|M3.5 10h17|M8 3v4|M16 3v4|M8 14.5h.01|M12 14.5h.01|M16 14.5h.01', 'tilt'],
  crews: ['c:9,8,3.2|M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4|c:17,7,2.4|M16 13.2c2.6.2 4.4 2 5 4.8', 'beat'],
  market: ['M4 8h16l-1.4 10.2a2 2 0 0 1-2 1.8H7.4a2 2 0 0 1-2-1.8z|M9 8V6a3 3 0 0 1 6 0v2', 'swing'],
  chat: ['r:5,10.5,14,10,2.5|M8 10.5V8a4 4 0 0 1 8 0v2.5|M12 14.5v2.5', 'tilt'],
  rewards: ['M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z', 'pop'],
  target: ['c:12,12,7.5|c:12,12,2.6|M12 1.5v4|M12 18.5v4|M1.5 12h4|M18.5 12h4', 'spin'],
  teleport: ['M12 2v6|M12 16v6|M4.9 4.9l4.2 4.2|M14.9 14.9l4.2 4.2|M2 12h6|M16 12h6|M4.9 19.1l4.2-4.2|M14.9 9.1l4.2-4.2', 'spin'],
  light: ['c:12,12,4|M12 2v2|M12 20v2|M4.9 4.9l1.4 1.4|M17.7 17.7l1.4 1.4|M2 12h2|M20 12h2|M4.9 19.1l1.4-1.4|M17.7 6.3l1.4-1.4', 'spin'],
  feed: ['M4 6h16|M4 12h10|M4 18h13', 'nudge'],
  compass: ['c:12,12,8.5|M15 9l-1.9 4.1L9 15l1.9-4.1z|M12 3.5v1.5', 'spin'],
  pin: ['M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z|c:12,10,2.4', 'bob'],
  camera: ['M3.5 8.5h3.2l1.6-2.5h7.4l1.6 2.5h3.2V19h-17z|c:12,13.2,3.6|M17.6 10.9h.01', 'tilt'],
  card: ['r:3,6,18,12.5,2.5|M3 10h18|M6.5 15h4', 'swing'],
  // calls
  phone: ['M5.2 3.5h3.3l1.6 4.2-2.1 1.4a11 11 0 0 0 6.9 6.9l1.4-2.1 4.2 1.6v3.3a2 2 0 0 1-2.2 2A17.5 17.5 0 0 1 3.2 5.7a2 2 0 0 1 2-2.2z', 'swing'],
  phoneOff: ['M5.2 3.5h3.3l1.6 4.2-2.1 1.4a11 11 0 0 0 6.9 6.9l1.4-2.1 4.2 1.6v3.3a2 2 0 0 1-2.2 2A17.5 17.5 0 0 1 3.2 5.7a2 2 0 0 1 2-2.2z|M3 3l18 18', 'swing'],
  video: ['r:2.5,6.5,13,11,2.5|M15.5 10.4l6-3.4v10l-6-3.4', 'tilt'],
  videoOff: ['r:2.5,6.5,13,11,2.5|M15.5 10.4l6-3.4v10l-6-3.4|M3 3l18 18', 'tilt'],
  mic: ['r:9,2.5,6,11.5,3|M5.5 11a6.5 6.5 0 0 0 13 0|M12 17.5v4', 'bob'],
  micOff: ['r:9,2.5,6,11.5,3|M5.5 11a6.5 6.5 0 0 0 13 0|M12 17.5v4|M3 3l18 18', 'bob'],
  flip: ['M4 9a8 8 0 0 1 14.5-3.5L20 7|M20 3v4h-4|M20 15a8 8 0 0 1-14.5 3.5L4 17|M4 21v-4h4', 'spin'],
  minimize: ['M9 4v5H4|M15 20v-5h5|M4 9l5-5|M20 15l-5 5', 'pop'],
  // camera angles (map view panel)
  views: ['c:12,12,2.6|e:12,12,9.5,4.2|M12 2.5v2.6|M12 18.9v2.6', 'spin'],
  vAim: ['M12 2.5v5.5|c:12,11,3|M12 14v1.6|M12 17.6v1.6|M12 21.2v.3', 'bob'],
  vTv: ['r:2.5,7,12.5,10,2|M15 10.6l6.5-3.1v9l-6.5-3.1', 'tilt'],
  vTop: ['r:3,6,18,12,2|c:12,12,2.4', 'pop'],
  vSouth: ['r:3,6,18,12,2|M7 15h10', 'nudge'],
  vNorth: ['r:3,6,18,12,2|M7 9h10', 'nudge'],
  vWest: ['r:3,6,18,12,2|M6.5 9.5v5', 'nudge'],
  vEast: ['r:3,6,18,12,2|M17.5 9.5v5', 'nudge'],
  vReverse: ['M12 21.5V16|c:12,13,3|M12 10V3|M9 5.8L12 3l3 2.8', 'bob'],
  // events + tickets
  calendar: ['r:3.5,5,17,15.5,2.5|M3.5 10h17|M8 3v4|M16 3v4|M8 14.5h.01|M12 14.5h.01|M16 14.5h.01', 'tilt'],
  ticket: ['M3.5 7.5h17v3a1.9 1.9 0 0 0 0 3.8v3.2h-17v-3.2a1.9 1.9 0 0 0 0-3.8z|M14.5 7.5v1.6|M14.5 11.2v1.6|M14.5 14.9v1.6', 'swing'],
  mail: ['r:3.5,5.5,17,13,2.5|M4.5 7.5l7.5 5.5 7.5-5.5', 'tilt'],
  star: ['M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z', 'pop'],
  bubble: ['M5 5h14a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 16h-7.5L7 19.5V16H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 5z|M8 9.5h8|M8 12.5h5', 'tilt'],
  lock: ['r:5,10.5,14,10,2.5|M8 10.5V8a4 4 0 0 1 8 0v2.5|M12 14.5v2.5', 'tilt'],
  shield: ['M12 3.5l7 2.8v5.2c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6.3z|M9.2 12.2l2 2 3.8-4', 'pop'],
  link: ['M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1 1|M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1-1', 'tilt'],
  globe: ['c:12,12,8.5|e:12,12,3.6,8.5|M3.5 12h17|M5 7.6h14|M5 16.4h14', 'spin'],
  note: ['M6 3.5h8.5L18 7v13.5H6z|M14.5 3.5V7H18|M9 11h6|M9 14h6|M9 17h3.5', 'tilt'],
  users: ['c:9,8,3.2|M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4|c:17,7,2.4|M16 13.2c2.6.2 4.4 2 5 4.8', 'beat'],
  user: ['c:12,8,3.8|M4.5 20.5c.8-4 3.8-6.3 7.5-6.3s6.7 2.3 7.5 6.3', 'bob'],
  hourglass: ['M7 3.5h10|M7 20.5h10|M8 3.5v2.4c0 2.6 4 3.5 4 6.1s-4 3.5-4 6.1v2.4|M16 3.5v2.4c0 2.6-4 3.5-4 6.1s4 3.5 4 6.1v2.4', 'spin'],
  clock: ['c:12,12,8.5|M12 7.5V12l3 2', 'spin'],
  scan: ['M4 8.5v-3A1.5 1.5 0 0 1 5.5 4h3|M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3|M20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3|M8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3|M6.5 12h11', 'scan'],
  flashlight: ['M8 3.5h8v4l-2 3v10h-4v-10l-2-3z|M8 7.5h8|M12 13.5v2', 'swing'],
  sparkle: ['M12 3.5l1.6 5.4 5.4 1.6-5.4 1.6L12 17.5l-1.6-5.4L5 10.5l5.4-1.6z|M18.5 16v4|M16.5 18h4', 'pop'],
  gift: ['r:4,9,16,4,1|M5.5 13v7.5h13V13|M12 9v11.5|M12 9c-1.5-3-5-3.5-5-1.2C7 9 9.5 9 12 9z|M12 9c1.5-3 5-3.5 5-1.2C17 9 14.5 9 12 9z', 'tilt'],
  stadium: ['e:12,10,8.5,3.5|M3.5 10v5c0 1.9 3.8 3.5 8.5 3.5s8.5-1.6 8.5-3.5v-5|M12 18.5v-4.3|M7 17.8v-3.9|M17 17.8v-3.9', 'pop'],
  hex: ['p:12,3 19.8,7.5 19.8,16.5 12,21 4.2,16.5 4.2,7.5', 'spin'],
  // actions
  close: ['M6.5 6.5l11 11|M17.5 6.5l-11 11', 'spin'],
  check: ['M5 12.5l4.2 4.2L19 7', 'pop'],
  plus: ['M12 5v14|M5 12h14', 'spin'],
  edit: ['M15 4.5l4.5 4.5L8.5 20H4v-4.5z|M13 6.5l4.5 4.5', 'tilt'],
  share: ['M12 15V4|M7.5 8.5L12 4l4.5 4.5|M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5', 'bob'],
  download: ['M12 4v11|M7 10l5 5 5-5|M5 19.5h14', 'drop'],
  external: ['M7 17L17 7|M9 7h8v8', 'nudge'],
  arrowRight: ['M5 12h14|M13 6l6 6-6 6', 'nudge'],
  arrowLeft: ['M19 12H5|M11 6l-6 6 6 6', 'nudge'],
  arrowUp: ['M12 19V5|M6 11l6-6 6 6', 'bob'],
  chevronDown: ['M6.5 9.5l5.5 5.5 5.5-5.5', 'drop'],
  crosshair: ['c:12,12,7|M12 2.5v4|M12 17.5v4|M2.5 12h4|M17.5 12h4|M12 12h.01', 'spin'],
  menu: ['M4 7h16|M4 12h16|M4 17h10', 'nudge'],
  monitor: ['r:3,4,18,12,2|M8 20h8|M12 16v4|M12 7.5a2.5 2.5 0 0 1 0 5', 'tilt'],
  expand: ['M14 4h6v6|M20 4l-6.5 6.5|M10 20H4v-6|M4 20l6.5-6.5', 'pop'],
  send: ['M4.5 11.5L20 4l-6.5 16-2.6-6.4z|M10.9 13.6L20 4', 'nudge'],
  instagram: ['r:3.5,3.5,17,17,5|c:12,12,4|M17.2 6.8h.01', 'pop'],
  xlogo: ['M4.5 4.5h4l11 15h-4z|M19 4.5l-6.2 7|M11.2 13.5L5 19.5', 'tilt'],
  youtube: ['r:2.5,5.5,19,13,4|M10 9.2v5.6l4.8-2.8z', 'pop'],
  tiktok: ['M13.5 3.5v11.2a3.3 3.3 0 1 1-3.3-3.3|M13.5 3.5c.4 2.6 2.1 4.3 4.8 4.6', 'bob'],
  linkedin: ['r:3.5,3.5,17,17,3|M8 10.5v6|M8 7.6h.01|M11.5 16.5v-6|M11.5 13c0-1.6 1-2.6 2.4-2.6s2.1 1 2.1 2.6v3.5', 'pop'],
  image: ['r:3,4,18,16,3|c:9,10,1.8|M21 16l-5-5-8 9', 'tilt'],
  shuffle: ['M16 3h5v5|M4 20L21 3|M21 16v5h-5|M15 15l6 6|M4 4l5 5', 'nudge'],
  search: ['c:11,11,6.5|M16 16l4.5 4.5', 'tilt'],
  trash: ['M4.5 7h15|M9.5 7V4.5h5V7|M6.5 7l1 13h9l1-13|M10.5 11v5.5|M13.5 11v5.5', 'tilt'],
  wallet: ['r:3.5,6.5,17,13,2.5|M3.5 10h12.5a2 2 0 0 1 0 4H14|M6 6.5l9-3 1.2 3', 'swing'],
  bell: ['M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5h-14z|M10 20.5h4', 'swing'],
  warn: ['M12 4l9 15.5H3z|M12 10v4.5|M12 17.2h.01', 'pop'],
  info: ['c:12,12,8.5|M12 11v5|M12 8h.01', 'pop'],
  // mood / vibe
  flame: ['M12 21c-3.6 0-6-2.4-6-5.7 0-3.8 3.4-5.4 3.4-9.3 2.6 1.4 4.2 3.6 4.5 6 .9-.6 1.5-1.6 1.7-2.8 1.5 1.5 2.4 3.6 2.4 6 0 3.4-2.4 5.8-6 5.8z|M12 21c-1.5 0-2.6-1-2.6-2.5 0-1.8 1.7-2.6 2.6-4 .9 1.4 2.6 2.2 2.6 4 0 1.5-1.1 2.5-2.6 2.5z', 'beat'],
  moon: ['M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z', 'tilt'],
  eye: ['M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z|c:12,12,2.8', 'pop'],
  // travel modes
  walk: ['c:13,4.8,1.7|M11.2 21l1.7-5.4-2.4-2.4.9-4.4|M10.4 8.8L7.5 11v3|M11.4 8.8l2.6 2.6 3 .9|M12.9 15.6l2.6 2 .8 3.4', 'bob'],
  bike: ['c:6,16,3.5|c:18,16,3.5|M6 16l4-7.5h6|M10 8.5l2 7.5|M18 16l-3.5-7.5|M13.5 6h2.5', 'nudge'],
  car: ['M5 17.5v-5l1.8-4.6a2 2 0 0 1 1.9-1.4h6.6a2 2 0 0 1 1.9 1.4L19 12.5v5|M5 12.5h14|M4 17.5h16|M6.5 17.5v2|M17.5 17.5v2|M8 15h.01|M16 15h.01', 'nudge'],
}

function Shape({ s }: { s: string }) {
  const k = s.slice(0, 2)
  const n = () => s.slice(2).split(',').map(Number)
  if (k === 'c:') {
    const [cx, cy, r] = n()
    return <circle cx={cx} cy={cy} r={r} pathLength={1} />
  }
  if (k === 'r:') {
    const [x, y, w, h, rx] = n()
    return <rect x={x} y={y} width={w} height={h} rx={rx} pathLength={1} />
  }
  if (k === 'e:') {
    const [cx, cy, rx, ry] = n()
    return <ellipse cx={cx} cy={cy} rx={rx} ry={ry} pathLength={1} />
  }
  if (k === 'p:') return <polygon points={s.slice(2)} pathLength={1} />
  return <path d={s} pathLength={1} />
}

export const hasIcon = (name: string) => name in I

/**
 * <Icon name="ticket" />. `loop` keeps the icon's motion going (live things: scanning, tracking). `draw={false}` skips
 * the draw-in (icons that re-mount often, e.g. inside lists that re-render).
 */
export function Icon({ name, className = 'h-5 w-5', strokeWidth = 1.5, loop = false, draw = true, title }: { name: string; className?: string; strokeWidth?: number; loop?: boolean; draw?: boolean; title?: string }) {
  const def = I[name]
  const [drawing, setDrawing] = useState(draw)
  useEffect(() => {
    if (!draw) return
    const t = setTimeout(() => setDrawing(false), 1300)
    return () => clearTimeout(t)
  }, [draw])
  if (!def) return null
  const [shapes, motion] = def
  return (
    <svg
      viewBox="0 0 24 24"
      className={`ic m-${motion} ${drawing ? 'ic-draw' : ''} ${loop ? 'ic-loop' : ''} ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      {shapes.split('|').map((s, i) => (
        <Shape key={i} s={s} />
      ))}
    </svg>
  )
}
