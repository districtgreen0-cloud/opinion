import { useState } from 'react'
import { useStore } from '../store'
import { Icon } from './bits'
import { AUTH_DEMO, type Account } from '../lib/auth'
import { demoProfile, saveProfile, SOCIALS, type ProfileForm, type SocialKey } from '../lib/profile'

const ICON: Record<SocialKey, string> = { instagram: 'instagram', x: 'xlogo', youtube: 'youtube', tiktok: 'tiktok', linkedin: 'linkedin', website: 'globe' }
const FIELD_TEXT: Record<string, string> = {
  firstName: 'First name is too long (40 max).',
  lastName: 'Last name is too long (40 max).',
  bio: 'Bio is too long (300 max).',
  'socials.instagram': 'That Instagram username doesn’t look right.',
  'socials.x': 'That X username doesn’t look right (15 letters, numbers or _).',
  'socials.youtube': 'That YouTube handle doesn’t look right.',
  'socials.tiktok': 'That TikTok username doesn’t look right.',
  'socials.linkedin': 'That LinkedIn handle doesn’t look right.',
  'socials.website': 'The website needs to be a normal link, e.g. yoursite.com.',
}

/** Account → "Your profile": name, bio and social links people see on your profile card. */
export default function ProfileEditor() {
  const account = useStore((s) => s.account)
  return account ? <Form key={account.id} account={account} /> : null
}

function Form({ account }: { account: Account }) {
  const toast = useStore((s) => s.toast)
  const saved = AUTH_DEMO ? demoProfile() : null
  const start: ProfileForm = saved ?? { firstName: account.firstName ?? '', lastName: account.lastName ?? '', bio: account.bio ?? '', socials: { ...(account.socials ?? {}) } }
  const [f, setF] = useState<ProfileForm>(start)
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState<string | null>(null)

  const dirty = JSON.stringify(f) !== JSON.stringify(start)
  const set = (p: Partial<ProfileForm>) => {
    setBad(null)
    setF((x) => ({ ...x, ...p }))
  }
  const save = async () => {
    setBusy(true)
    const r = await saveProfile(f)
    setBusy(false)
    if (!r.ok) {
      setBad(r.field ?? 'general')
      return toast(FIELD_TEXT[r.field ?? ''] ?? 'Couldn’t save your profile. Try again.', 'ember')
    }
    if (r.account) useStore.getState().setAccount(r.account)
    else useStore.getState().setAccount({ ...account, ...f })
    toast('Profile saved', 'mint')
  }
  const err = (k: string) => (bad === k ? '!border-[#ff6b6b] !ring-1 !ring-[#ff6b6b]/40' : '')

  return (
    <>
      <h3 className="sec-h">Your profile</h3>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-medium text-white/70">First name</span>
          <input className={`input ${err('firstName')}`} value={f.firstName} maxLength={40} onChange={(e) => set({ firstName: e.target.value })} placeholder="Jane" autoComplete="given-name" />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-medium text-white/70">Last name</span>
          <input className={`input ${err('lastName')}`} value={f.lastName} maxLength={40} onChange={(e) => set({ lastName: e.target.value })} placeholder="Doe" autoComplete="family-name" />
        </label>
      </div>
      <label className="mt-2.5 block">
        <span className="mb-1 flex justify-between text-[11.5px] font-medium text-white/70">
          Bio <span className="num font-normal text-fog">{f.bio.length}/300</span>
        </span>
        <textarea className={`input min-h-[76px] resize-y leading-snug ${err('bio')}`} value={f.bio} maxLength={300} rows={3} onChange={(e) => set({ bio: e.target.value })} placeholder="Share a little about your background and interests." />
      </label>

      <div className="mt-3 mb-1.5 text-[11.5px] font-medium text-white/70">Social links</div>
      <div className="space-y-2">
        {SOCIALS.map((s) => (
          <label key={s.key} className={`flex items-center overflow-hidden rounded-xl border border-white/10 bg-white/[.03] transition focus-within:border-white/30 ${err(`socials.${s.key}`)}`}>
            <span className="grid w-10 shrink-0 place-items-center self-stretch text-white/70" title={s.label}>
              <Icon name={ICON[s.key]} className="h-4 w-4" draw={false} />
            </span>
            {s.prefix && <span className="shrink-0 border-r border-white/10 bg-white/[.04] px-2.5 py-2 text-[12.5px] text-white/60">{s.prefix}</span>}
            <input
              className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-[13.5px] text-white outline-none placeholder:text-white/30"
              value={f.socials[s.key] ?? ''}
              onChange={(e) => set({ socials: { ...f.socials, [s.key]: e.target.value } })}
              placeholder={s.placeholder}
              aria-label={`${s.label}${s.prefix ? ' username' : ''}`}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode={s.key === 'website' ? 'url' : 'text'}
            />
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-fog">Paste a username or a full link, we keep just the name.</p>

      <button onClick={save} disabled={busy || !dirty} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13.5px] font-semibold text-black transition disabled:opacity-40">
        <Icon name="check" className="h-4 w-4" strokeWidth={2} draw={false} />
        {busy ? 'Saving…' : 'Save changes'}
      </button>
    </>
  )
}
