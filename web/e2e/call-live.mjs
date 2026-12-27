// Real 1:1 ZK Chat calls between two accounts in separate browsers, fake camera + mic.
// Needs the local stack: wrangler dev on :8787 and Vite on :4701 (VITE_API_URL=http://localhost:8787). Usage: node e2e/call-live.mjs
import { chromium } from 'playwright-core'
const URL_ = 'http://localhost:4701'
const OUT = new URL('./shots/', import.meta.url).pathname
const errs = [], R = {}
process.on('uncaughtException', async (e) => { console.log('FAILED:', e.message.split('\n')[0]); console.log(JSON.stringify(R, null, 1)); console.log('errors:', errs); process.exit(1) })
const b = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
const open = async (name) => {
  const c = await b.newContext({ viewport: { width: 420, height: 860 }, permissions: ['camera', 'microphone'] })
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(name + ': ' + e.message))
  await p.addInitScript(() => { sessionStorage.setItem('opinion:splash', '1'); sessionStorage.setItem('opinion:entered', '1'); localStorage.setItem('opinion:entered', '1') })
  await p.goto(URL_); await p.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 })
  const handle = await p.evaluate(async (n) => {
    const j = (u, body) => fetch('http://localhost:8787' + u, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
    const e = `${n}${Date.now()}@example.com`
    const s = await j('/api/auth/email/start', { email: e, intent: 'signup' })
    return (await j('/api/auth/email/verify', { email: e, code: s.devCode })).account.handle
  }, name)
  await p.reload(); await p.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 }); await p.waitForTimeout(3000)
  return { p, handle, name }
}
const dock = (u, n) => u.p.locator('nav').getByText(n, { exact: true }).click()
const phase = (u) => u.p.evaluate(() => window.__call?.getState().phase)
const until = (u, fn, arg, ms = 30000) => u.p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false)

const A = await open('ana'), B = await open('ben')

// signing: A's key now has a signing key on the relay → an unsigned post as A is refused
R.unsignedRefused = await A.p.evaluate(async () => {
  const me = window.__zk.getState().me
  const r = await fetch('http://localhost:8787/api/zk/rooms/abcdefgh12345678/signal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ envelope: { id: 'x1234567', from: me.fp, epoch: 0, iv: 'aaaaaaaaaaaaaaaa', ct: 'aaaa' } }) })
  return r.status
})

// A opens a DM with B and says hi (creates the room on both sides)
await dock(A, 'ZK Chat'); await A.p.waitForTimeout(800)
await A.p.getByRole('button', { name: '＋ Add person' }).click()
await A.p.getByRole('textbox', { name: 'Their handle' }).fill(B.handle)
await A.p.getByRole('button', { name: 'Find', exact: true }).click(); await A.p.waitForTimeout(1200)
await A.p.getByRole('button', { name: 'Message', exact: true }).click(); await A.p.waitForTimeout(1500)
await A.p.getByRole('textbox', { name: 'Encrypted message' }).fill('can I call you?')
await A.p.getByRole('button', { name: 'Send', exact: true }).click(); await A.p.waitForTimeout(800)
const roomId = await A.p.evaluate(() => window.__zk.getState().rooms[0]?.id)
// B (still on the map) learns about the room on its next sync and opens its socket
for (let i = 0; i < 4 && !(await B.p.evaluate((id) => window.__zk.getState().socketOpen(id), roomId)); i++) {
  await B.p.evaluate(() => window.__zk.getState().sync())
  await until(B, (id) => window.__zk.getState().socketOpen(id), roomId, 6000)
}
R.bSocket = await B.p.evaluate((id) => window.__zk.getState().socketOpen(id), roomId)
R.bSyncTries = await B.p.evaluate(() => window.__zk.getState().rooms.length)
R.diag = {
  b: await B.p.evaluate(async () => { const z = window.__zk.getState(); const fp = z.me?.fp; const r = await fetch('http://localhost:8787/api/zk/rooms?member=' + fp).then((r) => r.json()); return { fp: fp?.slice(0, 10), ready: z.ready, relayRooms: r.rooms?.length } }),
  a: await A.p.evaluate(async (id) => { const z = window.__zk.getState(); const room = z.rooms.find((r) => r.id === id); const srv = await fetch('http://localhost:8787/api/zk/rooms/' + id).then((r) => r.json()); return { members: room?.members.map((m) => m.slice(0, 10)), server: srv.members?.map((m) => m.slice(0, 10)) ?? srv } }, roomId),
}

// ── video call: A → B
await (await A.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await A.p.getByRole('menuitem', { name: `Video call ${B.handle}` }).click())
R.aRinging = await until(A, () => window.__call.getState().phase === 'outgoing', null, 8000)
R.bIncoming = await until(B, () => window.__call.getState().phase === 'incoming', null, 15000)
R.bSeesIncoming = await B.p.getByText('Incoming video call').count()
await B.p.screenshot({ path: OUT + 'call-incoming.png' })
await B.p.getByRole('button', { name: 'Accept' }).click()
R.aActive = await until(A, () => window.__call.getState().phase === 'active', null, 30000)
R.bActive = await until(B, () => window.__call.getState().phase === 'active', null, 30000)
await A.p.waitForTimeout(2500)
const media = (u) => u.p.evaluate(() => {
  const s = window.__call.getState()
  const v = [...document.querySelectorAll('video')].map((x) => ({ w: x.videoWidth, muted: x.muted, paused: x.paused }))
  const r = Object.values(s.peers)[0]?.stream
  return { remoteVideo: r?.getVideoTracks().length ?? 0, remoteAudio: r?.getAudioTracks().length ?? 0, live: r?.getTracks().every((t) => t.readyState === 'live'), videos: v.length }
})
R.aMedia = await media(A); R.bMedia = await media(B)
// bytes really flowing both ways
const bytes = (u) => u.p.evaluate(async () => {
  const pc = window.__callPc?.()
  if (!pc) return null
  let inV = 0, inA = 0
  ;(await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp') r.kind === 'video' ? (inV = r.bytesReceived) : (inA = r.bytesReceived) })
  return { inV, inA }
})
R.aBytes = await bytes(A); R.bBytes = await bytes(B)
await A.p.screenshot({ path: OUT + 'call-active-a.png' }); await B.p.screenshot({ path: OUT + 'call-active-b.png' })

// mute + camera off on A reflect in state
await A.p.getByRole('button', { name: 'Mute' }).click()
R.aMuted = await A.p.evaluate(() => window.__call.getState().local.getAudioTracks().every((t) => !t.enabled))
await A.p.getByRole('button', { name: 'Unmute' }).click()
// minimise → pill, map usable; expand back
await A.p.getByRole('button', { name: 'Minimise call' }).click()
R.aMini = await A.p.getByRole('button', { name: 'Open call' }).count()
await A.p.screenshot({ path: OUT + 'call-mini.png' })
await A.p.getByRole('button', { name: 'Open call' }).click()

// relay stored no call traffic: the room history is still just the one text message
R.historyOnlyText = await A.p.evaluate(async (id) => (await fetch(`http://localhost:8787/api/zk/rooms/${id}/messages?since=0`).then((r) => r.json())).messages.length, roomId)

// B hangs up → both idle
await B.p.getByRole('button', { name: 'End', exact: true }).click()
R.aEnded = await until(A, () => window.__call.getState().phase === 'idle', null, 10000)
R.bEnded = (await phase(B)) === 'idle'

// ── voice call: B → A, A declines
await B.p.evaluate(() => window.__zk.getState().sync())
await dock(B, 'ZK Chat'); await B.p.waitForTimeout(800)
await B.p.getByRole('list', { name: 'Chats' }).getByRole('button').first().click(); await B.p.waitForTimeout(800)
await (await B.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await B.p.getByRole('menuitem', { name: `Voice call ${A.handle}` }).click())
R.aIncomingVoice = await until(A, () => window.__call.getState().phase === 'incoming' && !window.__call.getState().video, null, 15000)
await A.p.getByRole('button', { name: 'Decline' }).click()
R.bSawDecline = await until(B, () => window.__call.getState().phase === 'idle', null, 10000)
R.declineToast = await B.p.getByText(/declined/).count()

console.log(JSON.stringify(R, null, 1))
console.log('errors:', errs)
await b.close()
