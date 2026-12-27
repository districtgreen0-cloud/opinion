import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'

/** Emoji sets (plain Unicode, so they travel through the encrypted chat unchanged). */
const SETS: { id: string; icon: string; label: string; list: string }[] = [
  { id: 'smile', icon: '😀', label: 'Smileys', list: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 🫥 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 🫤 😟 🙁 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 ☠️ 💩 🤡 👻 👽 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾' },
  { id: 'hands', icon: '👍', label: 'Gestures', list: '👍 👎 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👋 🤚 🖐️ ✋ 🖖 🫶 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 🦾 🫵 👀 👁️ 🧠 🫀 🗣️ 👤 👥 🫂 💃 🕺 🚶 🏃 🧍' },
  { id: 'heart', icon: '❤️', label: 'Hearts', list: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 🩷 🩵 🩶 💔 ❤️‍🔥 ❤️‍🩹 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💯 💢 💥 💫 💦 💨 🕳️ 💬 👁️‍🗨️ 🗨️ 💭 💤' },
  { id: 'party', icon: '🎉', label: 'Party', list: '🎉 🎊 🥳 🎈 🎁 🎂 🍾 🥂 🍻 🍺 🍷 🍸 🍹 🥃 🎶 🎵 🎤 🎧 🎸 🥁 🎷 🎺 🪩 🔥 ✨ 🌟 ⭐ ⚡ 🌈 🎯 🏆 🥇 🎟️ 🎫 🎪 🎭 🎬 📸 🕶️' },
  { id: 'food', icon: '🍕', label: 'Food', list: '🍕 🍔 🍟 🌭 🥪 🌮 🌯 🥙 🍝 🍜 🍣 🍱 🥟 🍤 🍗 🍖 🥩 🥓 🥚 🍳 🥞 🧇 🥐 🥖 🥨 🧀 🥗 🍿 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍦 🍨 🍧 🍓 🍒 🍑 🍉 🍌 🍋 🍊 🍎 🍐 🥑 🌶️ ☕ 🍵 🧋 🥤 🧃 🍼' },
  { id: 'place', icon: '🌍', label: 'Places', list: '🌍 🌎 🌏 🗺️ 📍 🧭 🏙️ 🌆 🌃 🌉 🏛️ 🏟️ 🏰 🗼 🗽 ⛪ 🕌 🏠 🏢 🏬 🏨 🏪 🏫 🏥 ⛲ 🎡 🎢 🏖️ 🏝️ ⛰️ 🏔️ 🌋 🏕️ 🌅 🌄 🌇 🚗 🚕 🚌 🚇 🚆 🚲 🛴 🛵 🏍️ ✈️ 🚀 🛳️ ⛵ 🚁 🌙 ☀️ ⛅ 🌧️ ⛈️ ❄️ ☔ 🌊' },
  { id: 'web3', icon: '🚀', label: 'Crypto', list: '🚀 🌕 💸 💰 💵 💶 💷 🪙 💎 🏦 📈 📉 📊 🧾 💳 🔐 🔑 🗝️ 🛡️ ⛓️ 🤝 🫡 🐂 🐻 🐋 🦈 🐸 🦍 🦄 🔮 🧪 🛠️ ⚙️ 💻 📱 🖥️ ⌨️ 🧑‍💻 📡 🛰️ ✅ ❌ ⚠️ 🔴 🟢 🟣 🟡 ⏳ ⌛' },
  { id: 'nature', icon: '🐶', label: 'Nature', list: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦅 🦉 🐺 🐴 🦋 🐝 🐞 🐢 🐍 🐙 🦑 🐠 🐬 🐳 🦖 🌵 🌲 🌳 🌴 🌱 🌿 🍀 🍁 🍂 🌷 🌹 🌺 🌸 🌼 🌻 🍄' },
]
const QUICK = ['👍', '❤️', '😂', '🔥', '🙌', '🎉', '😮', '🙏']
const RECENT_KEY = 'opinion:emojiRecent'
const loadRecent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
const saveRecent = (e: string) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...loadRecent().filter((x) => x !== e)].slice(0, 24)))
  } catch {
    /* private mode */
  }
}

/** True when a message is only 1–3 emoji (shown large, like other messengers). */
export function emojiOnly(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 32) return false
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)].map((s) => s.segment).filter((s) => s.trim()) : [...t].filter((s) => s.trim())
  return seg.length > 0 && seg.length <= 3 && seg.every((g) => /\p{Extended_Pictographic}/u.test(g))
}

/**
 * 😊 button + picker that inserts at the caret of the given input. Sits inside the chat composer; the panel opens
 * above it. Recent picks are remembered on this device.
 */
export function EmojiButton({ inputRef, value, onChange, bare = false }: { inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>; value: string; onChange: (v: string) => void; bare?: boolean }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState(() => (loadRecent().length ? 'recent' : 'smile'))
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const box = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  // the panel scrolls and clips, so the picker floats above the page, anchored over the 😊 button
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = box.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.min(320, innerWidth - 32)
      setAt({ left: Math.max(16, Math.min(r.left, innerWidth - w - 16)), bottom: innerHeight - r.top + 8 })
    }
    place()
    addEventListener('resize', place)
    visualViewport?.addEventListener('resize', place)
    return () => {
      removeEventListener('resize', place)
      visualViewport?.removeEventListener('resize', place)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const insert = (e: string) => {
    const el = inputRef.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const next = value.slice(0, start) + e + value.slice(end)
    if (el && el.maxLength > 0 && next.length > el.maxLength) return
    onChange(next)
    saveRecent(e)
    setRecent(loadRecent())
    requestAnimationFrame(() => {
      if (!el) return
      const at = start + e.length
      el.setSelectionRange(at, at)
      if (!window.matchMedia('(pointer: coarse)').matches) el.focus() // phones: keep the keyboard down while picking
    })
  }

  const list = tab === 'recent' ? recent : (SETS.find((s) => s.id === tab)?.list.split(' ') ?? [])
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((v) => !v)} className={bare ? `grid h-9 w-9 shrink-0 place-items-center rounded-full text-[19px] leading-none transition hover:bg-white/10 ${open ? 'bg-white/10' : ''}` : `btn-ghost grid h-full min-h-[42px] w-11 place-items-center !px-0 text-[20px] leading-none ${open ? '!border-white/40' : ''}`} aria-label="Emoji" aria-expanded={open} title="Emoji">
        😊
      </button>
      {open && at && createPortal(
        <div ref={pop} className="emoji-pop fixed z-[90] w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-2xl" style={{ left: at.left, bottom: at.bottom }} role="dialog" aria-label="Pick an emoji">
          <div className="flex gap-1 border-b border-white/[.08] px-2 py-2">
            {QUICK.map((e) => (
              <button key={e} type="button" onClick={() => insert(e)} className="grid h-9 flex-1 place-items-center rounded-lg text-[20px] hover:bg-white/[.08]" aria-label={`Insert ${e}`}>
                {e}
              </button>
            ))}
          </div>
          <div className="scroll-thin grid h-[196px] grid-cols-8 content-start gap-0.5 overflow-y-auto p-2">
            {list.length === 0 && <p className="col-span-8 py-6 text-center text-[12px] text-fog">Your recent emoji show up here.</p>}
            {list.map((e, i) => (
              <button key={e + i} type="button" onClick={() => insert(e)} className="grid aspect-square place-items-center rounded-lg text-[22px] hover:bg-white/[.08]" aria-label={`Insert ${e}`}>
                {e}
              </button>
            ))}
          </div>
          <div className="flex border-t border-white/[.08] px-1 py-1" role="tablist" aria-label="Emoji groups">
            <button type="button" role="tab" aria-selected={tab === 'recent'} onClick={() => setTab('recent')} className={`grid h-9 flex-1 place-items-center rounded-lg text-[16px] ${tab === 'recent' ? 'bg-white/[.12]' : 'opacity-60 hover:opacity-100'}`} aria-label="Recent" title="Recent">
              🕘
            </button>
            {SETS.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={tab === s.id} onClick={() => setTab(s.id)} className={`grid h-9 flex-1 place-items-center rounded-lg text-[16px] ${tab === s.id ? 'bg-white/[.12]' : 'opacity-60 hover:opacity-100'}`} aria-label={s.label} title={s.label}>
                {s.icon}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
