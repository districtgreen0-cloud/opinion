// Group video call (mesh) between three accounts in separate browsers, fake camera + mic.
// Needs the local stack: wrangler dev on :8787 and Vite on :4701. Usage: node e2e/group-call-live.mjs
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
const until = (u, fn, arg, ms = 30000) => u.p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false)
const connected = (u) => u.p.evaluate(() => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length)

const A = await open('ana'), B = await open('ben'), C = await open('cy')

// A adds B and C, then creates a private room with both
await dock(A, 'ZK Chat'); await A.p.waitForTimeout(800)
for (const U of [B, C]) {
  await A.p.getByRole('button', { name: '＋ Add person' }).click()
  await A.p.getByRole('textbox', { name: 'Their handle' }).fill(U.handle)
  await A.p.getByRole('button', { name: 'Find', exact: true }).click(); await A.p.waitForTimeout(1200)
  await A.p.locator('section button[aria-label=Close]').first().click(); await A.p.waitForTimeout(300)
  await A.p.locator('section button[aria-label=Close]').first().click(); await A.p.waitForTimeout(300)
}
await A.p.getByRole('button', { name: '＋ Private room' }).click()
await A.p.getByLabel('Room name').fill('Rooftop crew')
await A.p.locator('section').getByRole('button', { name: new RegExp(B.handle) }).click()
await A.p.locator('section').getByRole('button', { name: new RegExp(C.handle) }).click()
await A.p.getByRole('button', { name: /Create encrypted room/ }).click(); await A.p.waitForTimeout(1500)
R.groupButtons = await A.p.getByRole('button', { name: 'Call Rooftop crew', exact: true }).count()
const roomId = await A.p.evaluate(() => window.__zk.getState().rooms.find((r) => r.kind === 'group')?.id)
for (const U of [B, C]) {
  for (let i = 0; i < 4 && !(await U.p.evaluate((id) => window.__zk.getState().socketOpen(id), roomId)); i++) {
    await U.p.evaluate(() => window.__zk.getState().sync())
    await until(U, (id) => window.__zk.getState().socketOpen(id), roomId, 6000)
  }
  R[U.name + 'Socket'] = await U.p.evaluate((id) => window.__zk.getState().socketOpen(id), roomId)
  R[U.name + 'Rooms'] = await U.p.evaluate(() => window.__zk.getState().rooms.map((r) => r.kind + ':' + r.members.length))
}

// A starts a group video call → B and C ring
await (await A.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await A.p.getByRole('menuitem', { name: 'Group video call Rooftop crew' }).click())
R.bRings = await until(B, () => window.__call.getState().phase === 'incoming' && window.__call.getState().group, null, 15000)
R.cRings = await until(C, () => window.__call.getState().phase === 'incoming', null, 15000)
await B.p.screenshot({ path: OUT + 'gcall-incoming.png' })
await B.p.getByRole('button', { name: 'Join', exact: true }).click()
await C.p.getByRole('button', { name: 'Decline', exact: true }).click()
R.abConnected = await until(A, () => Object.values(window.__call.getState().peers).some((p) => p.status === 'connected'), null, 30000)
R.aSawDeclineButStays = (await A.p.evaluate(() => window.__call.getState().phase)) === 'active'

// A re-rings C from "Add" → C joins → full mesh (everyone sees 2 others)
await A.p.getByRole('button', { name: 'Add', exact: true }).click()
await A.p.screenshot({ path: OUT + 'gcall-add.png' })
await A.p.getByRole('button', { name: `Ring ${C.handle}` }).click()
await A.p.getByRole('button', { name: 'Close add people' }).click()
R.cRungAgain = await until(C, () => window.__call.getState().phase === 'incoming', null, 15000)
await C.p.getByRole('button', { name: 'Join', exact: true }).click()
R.meshA = await until(A, () => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length === 2, null, 30000)
R.meshB = await until(B, () => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length === 2, null, 30000)
R.meshC = await until(C, () => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length === 2, null, 30000)
await A.p.waitForTimeout(2500)
R.cVideoFromBoth = await C.p.evaluate(() => Object.values(window.__call.getState().peers).map((p) => p.stream?.getVideoTracks().length ?? 0))
R.bytesIntoC = await C.p.evaluate(async () => {
  const out = []
  for (const p of Object.values(window.__call.getState().peers)) {
    let v = 0
    ;(await window.__callPc(p.fp).getStats()).forEach((r) => r.type === 'inbound-rtp' && r.kind === 'video' && (v = r.bytesReceived))
    out.push(v)
  }
  return out
})
await A.p.screenshot({ path: OUT + 'gcall-grid.png' })

// B leaves → A and C keep talking; B sees a "Join call" bar and rejoins
await B.p.getByRole('button', { name: 'End', exact: true }).click()
R.aDownToOne = await until(A, () => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length === 1, null, 15000)
await dock(B, 'ZK Chat'); await B.p.waitForTimeout(600)
await B.p.getByRole('list', { name: 'Chats' }).getByRole('button', { name: /Rooftop crew/ }).click()
R.joinBar = await until(B, () => !!document.querySelector('[aria-label="Join the call in this room"]'), null, 20000)
await B.p.screenshot({ path: OUT + 'gcall-joinbar.png' })
await B.p.getByRole('button', { name: 'Join the call in this room' }).click()
R.bRejoined = await until(B, () => Object.values(window.__call.getState().peers).filter((p) => p.status === 'connected').length === 2, null, 30000)
R.counts = [await connected(A), await connected(B), await connected(C)]

// everyone hangs up
for (const U of [A, B, C]) await U.p.getByRole('button', { name: 'End', exact: true }).click().catch(() => {})
await A.p.waitForTimeout(1500)
R.allIdle = (await Promise.all([A, B, C].map((U) => U.p.evaluate(() => window.__call.getState().phase)))).every((p) => p === 'idle')

console.log(JSON.stringify(R, null, 1))
console.log('errors:', errs)
await b.close()
