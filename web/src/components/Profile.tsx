import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import gsap from 'gsap'
import { useStore } from '../store'
import { useZk } from '../zkStore'
import { cityData } from '../data/mock'
import { cellCenter } from '../lib/h3'
import { ago } from '../lib/format'
import { avatarColor } from '../lib/avatars'
import { kindOf } from '../lib/types'
import { Avatar, reduced, Icon } from './bits'
import { demoProfile, fetchProfile, SOCIALS, type PublicProfile, type SocialKey } from '../lib/profile'
import { AUTH_DEMO } from '../lib/auth'

const SOCIAL_ICON: Record<SocialKey, string> = { instagram: 'instagram', x: 'xlogo', youtube: 'youtube', tiktok: 'tiktok', linkedin: 'linkedin', website: 'globe' }

/** Wrap any avatar / handle: tap → small profile card (anchored where you tapped). */
export function Person({ handle, avatar, children, className = '' }: { handle: string; avatar: string; children: ReactNode; className?: string }) {
  const open = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    useStore.getState().openProfile({ handle, avatar, x: r.left + r.width / 2, y: r.bottom })
  }
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={`View ${handle}'s profile`}
      onClick={open}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && open(e)}
      className={`cursor-pointer rounded-full transition-[filter,opacity] hover:brightness-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/40 ${className}`}
    >
      {children}
    </span>
  )
}

const VIBE: Record<string, { label: string; c: string }> = {
  out: { label: 'out tonight', c: '#ff5a1f' },
  chill: { label: 'chilling', c: '#8c8ca0' },
  looking: { label: 'looking for plans', c: '#3dffa8' },
}

/** The small glass profile card: who they are, what they post here, add friend. */
export default function ProfileCard() {
  const p = useStore((s) => s.profile)
  const close = () => useStore.getState().openProfile(null)
  const comments = useStore((s) => s.comments)
  const city = useStore((s) => s.city)
  const me = useStore((s) => s.me.handle)
  const link = useStore((s) => (p ? s.friendLinks[p.handle] : undefined))
  const ref = useRef<HTMLDivElement>(null)
  // public profile (name, bio, socials, hosted / attended) from the server; demo: your own saved profile
  const [pub, setPub] = useState<PublicProfile | null>(null)
  useEffect(() => {
    setPub(null)
    if (!p) return
    if (AUTH_DEMO) {
      const d = p.handle === useStore.getState().me.handle ? demoProfile() : null
      if (d) setPub({ handle: p.handle, avatar: p.avatar, firstName: d.firstName || null, lastName: d.lastName || null, bio: d.bio || null, socials: d.socials, joinedAt: 0, hosted: 0, attended: 0 })
      return
    }
    let live = true
    fetchProfile(p.handle).then((r) => live && setPub(r))
    return () => {
      live = false
    }
  }, [p])

  const info = useMemo(() => {
    if (!p) return null
    const posts = comments.filter((c) => c.handle === p.handle)
    const onMap = cityData(city).friends.find((f) => f.handle === p.handle)
    return {
      posts,
      hexes: new Set(posts.map((c) => c.cell)).size,
      topics: posts.filter((c) => kindOf(c) === 'topic').length,
      jobs: posts.filter((c) => kindOf(c) === 'job').length,
      last: posts[0]?.createdAt,
      onMap,
      recent: posts.filter((c) => kindOf(c) !== 'reply').slice(0, 2),
    }
  }, [p, comments, city])

  // place next to the tap, clamped inside the screen; pop in
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !p) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const x = Math.min(Math.max(12, (p.x ?? innerWidth / 2) - w / 2), innerWidth - w - 12)
    let y = (p.y ?? innerHeight / 2) + 10
    if (y + h > innerHeight - 90) y = Math.max(12, (p.y ?? innerHeight / 2) - h - 40)
    el.style.left = `${x}px`
    el.style.top = `${y}px`
    if (!reduced()) gsap.fromTo(el, { opacity: 0, y: -8, scale: 0.94, filter: 'blur(6px)' }, { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: 0.35, ease: 'expo.out' })
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [p])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !p || !pub) return
    const h = el.offsetHeight
    const top = parseFloat(el.style.top) || 12
    if (top + h > innerHeight - 90) el.style.top = `${Math.max(12, innerHeight - 90 - h)}px`
  }, [pub, p])

  if (!p || !info) return null
  const fullName = [pub?.firstName, pub?.lastName].filter(Boolean).join(' ')
  const links = pub ? SOCIALS.filter((x) => pub.socials[x.key]).map((x) => ({ key: x.key, label: x.label, href: x.href(pub.socials[x.key]!) })) : []
  const self = p.handle === me
  const vibe = info.onMap ? VIBE[info.onMap.vibe] : undefined
  const ring = avatarColor(p.avatar)
  const s = useStore.getState()
  return (
    <div className="fixed inset-0 z-[45]" onClick={close} role="presentation">
      <div
        ref={ref}
        role="dialog"
        aria-label={`${p.handle} profile`}
        onClick={(e) => e.stopPropagation()}
        className="glass-strong fixed w-[268px] rounded-[20px] p-3.5 shadow-[0_20px_60px_rgba(0,0,0,.6)]"
        style={{ left: -999, top: -999, background: 'var(--panel-solid)' }}
      >
        <div className="flex items-center gap-2.5">
          <Avatar id={p.avatar} handle={p.handle} size={42} ring={link?.status === 'friends' ? '#14f195' : ring} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[15px] leading-tight font-semibold tracking-[-0.01em] text-white">{fullName || p.handle}</span>
              {link?.status === 'friends' && <span className="rounded bg-[#14f195]/15 px-1 font-mono text-[8.5px] tracking-[0.12em] text-[#14f195]">FRIEND</span>}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-fog">
              {info.onMap?.online ? <span className="live-dot" /> : null}
              {fullName && <span className="max-w-[55%] shrink-0 truncate text-white/60">{p.handle} ·</span>}
              {vibe ? <span style={{ color: vibe.c }}>{vibe.label}</span> : info.last ? <>active {ago(info.last)}</> : <>new here</>}
              <span>· {city.name}</span>
            </div>
          </div>
          <button onClick={close} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] text-white/45 hover:bg-white/10 hover:text-white" aria-label="Close profile">
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>

        {pub?.bio && <p className="mt-2.5 line-clamp-3 text-[12px] leading-snug whitespace-pre-line text-white/75">{pub.bio}</p>}
        {pub && (pub.hosted > 0 || pub.attended > 0 || pub.joinedAt > 0 || links.length > 0) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] text-fog">
            {(pub.hosted > 0 || pub.attended > 0) && (
              <span>
                <b className="num text-white">{pub.hosted}</b> Hosted <b className="num ml-1.5 text-white">{pub.attended}</b> Attended
              </span>
            )}
            {pub.joinedAt > 0 && <span className="inline-ic"><Icon name="calendar" className="h-3 w-3" draw={false} />Joined {new Date(pub.joinedAt).toLocaleDateString([], { month: 'long', year: 'numeric' })}</span>}
          </div>
        )}
        {links.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {links.map((l) => (
              <a key={l.key} href={l.href} target="_blank" rel="noopener noreferrer nofollow" className="grid h-8 w-8 place-items-center rounded-full bg-white/[.05] text-white/75 ring-1 ring-white/10 transition hover:bg-white/[.12] hover:text-white" aria-label={`${p.handle} on ${l.label}`} title={l.label}>
                <Icon name={SOCIAL_ICON[l.key]} className="h-4 w-4" draw={false} />
              </a>
            ))}
          </div>
        )}
        <div className="mt-3 grid grid-cols-4 divide-x divide-white/[.08] rounded-xl bg-white/[.03] py-2 text-center ring-1 ring-white/[.06]">
          {[
            [info.posts.length, 'posts'],
            [info.hexes, 'hexes'],
            [info.topics, 'OPINIONS'],
            [info.jobs, 'jobs'],
          ].map(([n, l]) => (
            <div key={l}>
              <div className="num text-[14px] leading-none font-semibold text-white">{n}</div>
              <div className="mt-1 text-[8.5px] font-medium tracking-[0.12em] text-fog uppercase">{l}</div>
            </div>
          ))}
        </div>

        {info.recent.length > 0 && (
          <>
          <div className="sec-h !mt-3 !mb-1 !text-[9px]">Recent</div>
          <ul className="relative ml-1.5 border-l border-white/[.1] pl-2">
            {info.recent.map((c) => (
              <li key={c.id} className="relative before:absolute before:top-[11px] before:-left-[11.5px] before:h-[6px] before:w-[6px] before:rounded-full before:bg-white/40 before:ring-2 before:ring-[var(--panel-solid)]">
                <button
                  onClick={() => {
                    const [lng, lat] = cellCenter(c.cell)
                    s.flyTo(lng, lat, 16.8)
                    s.selectCell(c.cell)
                    s.setTab('explore')
                    close()
                  }}
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-white/[.05]"
                >
                  <span className="block truncate text-[12px] leading-snug text-white/85">{c.title ?? c.text}</span>
                  <span className="block text-[10px] text-fog">{ago(c.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
          </>
        )}

        <div className="hair mt-3" />
        <div className="mt-3 flex gap-1.5">
          {self ? (
            <div className="flex-1 rounded-xl py-1.5 text-center text-[11.5px] text-fog ring-1 ring-white/10">That's you</div>
          ) : link?.status === 'friends' ? (
            <>
              <button
                onClick={() => {
                  useZk.getState().requestDm(p.handle)
                  s.setTab('chat')
                  close()
                }}
                className="flex-1 rounded-xl bg-gradient-to-r from-[#9945ff] to-[#14f195] py-1.5 text-[12px] font-semibold text-black transition-[filter] hover:brightness-110"
              >
                Message
              </button>
              <button onClick={() => s.removeFriend(p.handle)} className="btn-black !rounded-xl !px-2.5 !py-1.5 text-[11px]" aria-label={`Remove ${p.handle} from friends`}>
                <span className="inline-ic"><Icon name="check" className="h-3.5 w-3.5" />Friends</span>
              </button>
            </>
          ) : link?.status === 'incoming' ? (
            <>
              <button onClick={() => s.addFriend(p.handle, p.avatar)} className="flex-1 rounded-xl bg-gradient-to-r from-[#9945ff] to-[#14f195] py-1.5 text-[12px] font-semibold text-black transition-[filter] hover:brightness-110">
                Accept request
              </button>
              <button onClick={() => s.removeFriend(p.handle)} className="btn-black !rounded-xl !px-2.5 !py-1.5 text-[11px] text-white/70" aria-label={`Decline ${p.handle}'s friend request`}>
                Decline
              </button>
            </>
          ) : link?.status === 'pending' ? (
            <button onClick={() => s.removeFriend(p.handle)} className="btn-black flex-1 !rounded-xl !py-1.5 text-[12px] text-white/70">
              Requested · cancel
            </button>
          ) : (
            <button
              onClick={() => s.addFriend(p.handle, p.avatar)}
              className="flex-1 rounded-xl bg-gradient-to-r from-[#9945ff] to-[#14f195] py-1.5 text-[12px] font-semibold text-black transition-[filter] hover:brightness-110"
            >
              <span className="inline-ic justify-center"><Icon name="plus" className="h-3.5 w-3.5" />Add friend</span>
            </button>
          )}
          {info.onMap && (
            <button
              onClick={() => {
                s.flyTo(info.onMap!.lng, info.onMap!.lat, 17)
                s.setTab('explore')
                close()
              }}
              className="btn-black !rounded-xl !px-2.5 !py-1.5 text-[11px]"
              aria-label={`Find ${p.handle} on the map`}
            >
              <Icon name="pin" className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
