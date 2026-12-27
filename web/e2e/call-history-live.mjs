// Call history entries in chat (ended / declined / missed), missed-call alert, push sign-up.
// Needs the local stack: wrangler dev on :8787 and Vite on :4701. Usage: node e2e/call-history-live.mjs
import { chromium } from 'playwright-core'
const URL_ = 'http://localhost:4701'
const OUT = new URL('./shots/', import.meta.url).pathname
const errs = [], R = {}
process.on('uncaughtException', (e) => { console.log('FAILED:', e.message.split('\n')[0]); console.log(JSON.stringify(R, null, 1)); console.log('errors:', errs); process.exit(1) })
const b = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
const open = async (name) => {
  const c = await b.newContext({ viewport: { width: 420, height: 860 }, permissions: ['camera', 'microphone', 'notifications'] })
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
const sees = (u, re) => u.p.getByText(re).count()

const A = await open('ana'), B = await open('ben')

// notifications: the card turns them on (service worker + push subscription bound to the chat key)
await dock(A, 'ZK Chat'); await A.p.waitForTimeout(800)
R.notifyCard = await A.p.getByText('Ring me when the app is closed').count()
R.swRegistered = await A.p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))
await A.p.getByRole('button', { name: 'Turn on notifications' }).click().catch(() => {})
await A.p.waitForTimeout(4000)
R.pushState = await A.p.evaluate(() => document.body.innerText.includes('Ring me when the app is closed') ? 'card still shown' : 'on')

// DM between A and B
await A.p.getByRole('button', { name: '＋ Add person' }).click()
await A.p.getByRole('textbox', { name: 'Their handle' }).fill(B.handle)
await A.p.getByRole('button', { name: 'Find', exact: true }).click(); await A.p.waitForTimeout(1200)
await A.p.getByRole('button', { name: 'Message', exact: true }).click(); await A.p.waitForTimeout(1500)
await A.p.getByRole('textbox', { name: 'Encrypted message' }).fill('hey'); await A.p.getByRole('button', { name: 'Send', exact: true }).click(); await A.p.waitForTimeout(800)
const roomId = await A.p.evaluate(() => window.__zk.getState().rooms[0]?.id)
for (let i = 0; i < 4 && !(await B.p.evaluate((id) => window.__zk.getState().socketOpen(id), roomId)); i++) {
  await B.p.evaluate(() => window.__zk.getState().sync()); await until(B, (id) => window.__zk.getState().socketOpen(id), roomId, 6000)
}

// 1 · finished video call → "Video call · 0:0x" on both sides
await (await A.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await A.p.getByRole('menuitem', { name: `Video call ${B.handle}` }).click())
await until(B, () => window.__call.getState().phase === 'incoming', null, 15000)
await B.p.getByRole('button', { name: 'Accept' }).click()
await until(A, () => window.__call.getState().phase === 'active', null, 30000)
await A.p.waitForTimeout(3000)
await B.p.getByRole('button', { name: 'End', exact: true }).click()
await A.p.waitForTimeout(2500)
R.aEndedEntry = await sees(A, /^Video call · 0:0\d$/)
await dock(B, 'ZK Chat'); await B.p.waitForTimeout(600)
await B.p.getByRole('list', { name: 'Chats' }).getByRole('button').first().click(); await B.p.waitForTimeout(1200)
R.bEndedEntry = await sees(B, /^Video call · 0:0\d$/)

// 2 · B rings A by voice, A declines → "Declined voice call" (A) / "Voice call · declined" (B)
await (await B.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await B.p.getByRole('menuitem', { name: `Voice call ${A.handle}` }).click())
await until(A, () => window.__call.getState().phase === 'incoming', null, 15000)
await A.p.getByRole('button', { name: 'Decline' }).click()
await B.p.waitForTimeout(2500)
R.bDeclinedEntry = await sees(B, /^Voice call · declined$/)
R.aDeclinedEntry = await sees(A, /^Declined voice call$/)

// 3 · missed: B is on the map; A video-calls, gives up after 4 s → B gets "Missed video call" (entry + alert + unread)
await B.p.locator('section button[aria-label=Close]').first().click(); await B.p.waitForTimeout(300)
await B.p.locator('section button[aria-label=Close]').first().click().catch(() => {}); await B.p.waitForTimeout(300)
await dock(B, 'Explore'); await B.p.waitForTimeout(500)
await (await A.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(), await A.p.getByRole('menuitem', { name: `Video call ${B.handle}` }).click())
await until(B, () => window.__call.getState().phase === 'incoming', null, 15000)
await A.p.waitForTimeout(4000)
await A.p.getByRole('button', { name: 'End', exact: true }).click()
R.bMissedToast = await until(B, () => /Missed video call from/.test(document.body.innerText), null, 10000)
await B.p.screenshot({ path: OUT + 'missed-toast.png' })
R.bUnread = await B.p.evaluate(() => Object.values(window.__zk.getState().unread).reduce((a, n) => a + n, 0))
await dock(B, 'ZK Chat'); await B.p.waitForTimeout(600)
R.bListPreview = await sees(B, /Missed video call/)
await B.p.getByRole('list', { name: 'Chats' }).getByRole('button').first().click(); await B.p.waitForTimeout(1200)
R.bMissedEntry = await sees(B, /^Missed video call$/)
R.callBack = await B.p.getByRole('button', { name: 'Call back' }).count()
await B.p.screenshot({ path: OUT + 'call-history.png' })
R.aNoAnswerEntry = await sees(A, /^Video call · no answer$/)

console.log(JSON.stringify(R, null, 1))
console.log('errors:', errs)
await b.close()
