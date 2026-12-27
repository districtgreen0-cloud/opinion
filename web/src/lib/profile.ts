import { AUTH_DEMO, call, type Account } from './auth'

/** Profile fields + social links (backend: worker/src/auth.ts PATCH /api/auth/me, GET /api/profile/:handle). */
export type SocialKey = 'instagram' | 'x' | 'youtube' | 'tiktok' | 'linkedin' | 'website'
export type Socials = Partial<Record<SocialKey, string>>

export const SOCIALS: { key: SocialKey; label: string; prefix: string; placeholder: string; href: (v: string) => string }[] = [
  { key: 'instagram', label: 'Instagram', prefix: 'instagram.com/', placeholder: 'username', href: (v) => `https://instagram.com/${encodeURIComponent(v.replace(/^@/, ''))}` },
  { key: 'x', label: 'X', prefix: 'x.com/', placeholder: 'username', href: (v) => `https://x.com/${encodeURIComponent(v.replace(/^@/, ''))}` },
  { key: 'youtube', label: 'YouTube', prefix: 'youtube.com/@', placeholder: 'username', href: (v) => `https://youtube.com/@${encodeURIComponent(v.replace(/^@/, ''))}` },
  { key: 'tiktok', label: 'TikTok', prefix: 'tiktok.com/@', placeholder: 'username', href: (v) => `https://tiktok.com/@${encodeURIComponent(v.replace(/^@/, ''))}` },
  { key: 'linkedin', label: 'LinkedIn', prefix: 'linkedin.com/in/', placeholder: 'handle', href: (v) => `https://linkedin.com/in/${encodeURIComponent(v.replace(/^@/, ''))}` },
  { key: 'website', label: 'Website', prefix: '', placeholder: 'Your website', href: (v) => (/^https?:\/\//i.test(v) ? v : `https://${v.replace(/^[a-z]+:/i, '')}`) },
]

export type PublicProfile = {
  handle: string
  avatar: string
  firstName: string | null
  lastName: string | null
  bio: string | null
  socials: Socials
  joinedAt: number
  hosted: number
  attended: number
}

export type ProfileForm = { firstName: string; lastName: string; bio: string; socials: Socials }

const DEMO_KEY = 'opinion:profileDemo'
export const demoProfile = (): ProfileForm | null => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_KEY) ?? 'null')
  } catch {
    return null
  }
}

export async function saveProfile(p: ProfileForm): Promise<{ ok: true; account?: Account } | { ok: false; error: string; field?: string }> {
  if (AUTH_DEMO) {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(p))
    } catch {
      /* storage blocked */
    }
    return { ok: true }
  }
  const r = await call<{ account: Account }>('/api/auth/me', { method: 'PATCH', body: JSON.stringify(p) })
  if (r.ok) return { ok: true, account: r.data.account }
  return { ok: false, error: r.error, field: r.data?.field as string | undefined }
}

export async function fetchProfile(handle: string): Promise<PublicProfile | null> {
  if (AUTH_DEMO) return null
  const r = await call<{ profile: PublicProfile }>(`/api/profile/${encodeURIComponent(handle.replace(/^@/, ''))}`)
  return r.ok ? r.data.profile : null
}
