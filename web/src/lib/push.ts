import { create } from 'zustand'
import { LIVE } from './api'
import { useStore } from '../store'
import { useZk } from '../zkStore'

/**
 * Push notifications for calls (ringing), missed calls and messages when the app is closed.
 * public/sw.js shows them; the Worker sends them (worker/src/push.ts). iPhone/iPad: only for the app added to the
 * Home Screen (iOS 16.4+) — Safari tabs can't receive web push.
 */
const RAW = import.meta.env.VITE_API_URL as string | undefined
const BASE = (RAW ?? '').replace(/\/$/, '')

export type PushState = 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on' | 'working'
export const usePush = create<{ state: PushState }>(() => ({ state: 'off' }))

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

function current(): PushState {
  if (isIOS() && !standalone()) return 'ios-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return 'off'
}

let reg: Promise<ServiceWorkerRegistration | null> | null = null
export function registerSW() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null)
  reg ??= navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null)
  return reg
}

const keyBytes = (b64u: string) => {
  const t = b64u.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(t + '==='.slice((t.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/** Subscribe this device and bind it to my chat identity. `ask` = may show the permission prompt (needs a tap). */
async function subscribe(ask: boolean): Promise<PushState> {
  const st = current()
  if (st !== 'off' || !LIVE) return st
  const me = useZk.getState().me
  if (!me) return 'off'
  if (Notification.permission !== 'granted') {
    if (!ask) return 'off'
    if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'denied' : 'off'
  }
  const r = await registerSW()
  if (!r) return 'unsupported'
  const k = await fetch(`${BASE}/api/push/key`).then((x) => (x.ok ? x.json() : null)).catch(() => null) as { key?: string } | null
  if (!k?.key) return 'unsupported'
  await navigator.serviceWorker.ready
  let sub = await r.pushManager.getSubscription()
  // a subscription made for another server key can't be reused
  const want = keyBytes(k.key)
  const have = sub?.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null
  if (sub && have && (have.length !== want.length || have.some((b, i) => b !== want[i]))) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want })
  const res = await fetch(`${BASE}/api/push/subscribe`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fp: me.fp, sub: sub.toJSON() }) })
  return res.ok ? 'on' : 'off'
}

/** Button: turn notifications on. */
export async function enablePush(): Promise<PushState> {
  usePush.setState({ state: 'working' })
  let st: PushState
  try {
    st = await subscribe(true)
  } catch {
    st = 'off'
  }
  usePush.setState({ state: st })
  if (st === 'on') useStore.getState().toast('Notifications on · calls and messages will reach you when OPINION is closed', 'mint')
  else if (st === 'denied') useStore.getState().toast('Notifications are blocked. Allow them for this site in your browser settings.', 'ember')
  return st
}

/** On every start: keep this device's subscription fresh (no prompt). */
export async function syncPush() {
  try {
    usePush.setState({ state: current() })
    if (current() === 'off' && Notification.permission === 'granted') usePush.setState({ state: await subscribe(false) })
  } catch {
    /* push unavailable */
  }
}

// ── notification taps → open the chat (and the call) they're about
function openFrom(url: string) {
  let u: URL
  try {
    u = new URL(url, location.origin)
  } catch {
    return
  }
  const room = u.searchParams.get('chat')
  if (!room) return
  useStore.getState().setTab('chat')
  useZk.getState().requestRoom(room)
}
export function wireDeepLinks() {
  if (new URLSearchParams(location.search).has('chat')) {
    openFrom(location.href)
    const u = new URL(location.href)
    u.searchParams.delete('chat')
    u.searchParams.delete('call')
    history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash)
  }
  navigator.serviceWorker?.addEventListener('message', (e) => {
    const d = e.data as { type?: string; url?: string }
    if (d?.type === 'opinion:open' && d.url) openFrom(d.url)
  })
}

/** Ask the server to push a test notification to all of my devices; returns what each push service answered. */
export async function testPush(): Promise<{ service: string; status: number | string }[] | null> {
  try {
    const r = await fetch(`${BASE}/api/push/test`, { method: 'POST', credentials: 'include' })
    return r.ok ? ((await r.json()) as { results: { service: string; status: number | string }[] }).results : null
  } catch {
    return null
  }
}
export const platform = (): 'ios' | 'android' | 'other' => (isIOS() ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'other')
