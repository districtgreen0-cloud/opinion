import { useRef, type ReactNode } from 'react'
import { EmojiButton } from './EmojiPicker'
import { Avatar, Icon } from './bits'

/** Chat composer: one rounded pill (emoji · text · round send). Enter sends. */
export function Composer({ value, onChange, onSend, placeholder, maxLength = 1000, busy = false, label }: { value: string; onChange: (v: string) => void; onSend: () => void; placeholder: string; maxLength?: number; busy?: boolean; label?: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const can = !!value.trim() && !busy
  return (
    <form
      className="composer flex items-center gap-1 rounded-full p-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (can) onSend()
      }}
    >
      <EmojiButton inputRef={inputRef} value={value} onChange={onChange} bare />
      <input
        ref={inputRef}
        className="min-w-0 flex-1 bg-transparent px-1.5 py-2 text-[14px] text-white outline-none placeholder:text-white/35"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
      />
      <button className={`send-btn grid h-9 w-9 shrink-0 place-items-center rounded-full transition ${can ? 'is-on' : ''}`} disabled={!can} aria-label="Send">
        <Icon name="send" className="h-[17px] w-[17px]" strokeWidth={1.7} draw={false} />
      </button>
    </form>
  )
}

/** Rounded name pill for chat headers, in the dock-tab glass style. */
export function PersonPill({ avatar, handle, verified, sub, icon, onClick }: { avatar?: string; handle: string; verified?: boolean; sub?: ReactNode; icon?: string; onClick?: () => void }) {
  const inner = (
    <>
      {avatar ? <Avatar id={avatar} handle={handle} size={30} /> : <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#9945ff] to-[#14f195] text-black"><Icon name={icon ?? 'users'} className="h-4 w-4" strokeWidth={1.8} /></span>}
      <span className="min-w-0 text-left">
        <span className="flex items-center gap-1 truncate text-[15px] leading-tight font-semibold tracking-[-0.01em] text-white">
          <span className="truncate">{handle}</span>
          {verified && <Icon name="check" className="h-3.5 w-3.5 text-[#14f195]" strokeWidth={2} />}
        </span>
        {sub && <span className="block truncate text-[10.5px] leading-tight font-normal text-fog">{sub}</span>}
      </span>
    </>
  )
  const cls = 'person-pill inline-flex max-w-full items-center gap-2.5 rounded-full py-1 pr-4 pl-1'
  return onClick ? (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  ) : (
    <span className={cls}>{inner}</span>
  )
}
