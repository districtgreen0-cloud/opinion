// Real Web Push end to end: relay → Google FCM → Chrome → service worker notification.
// A uses a persistent (non-incognito) profile — Chrome disables push in incognito-style contexts.
// Needs the local stack (wrangler dev :8787 with VAPID keys in .dev.vars, Vite :4701). Usage: node e2e/push-live.mjs
import { chromium } from 'playwright-core'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
const URL_ = 'http://localhost:4701'
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']
const errs = [], R = {}
let shotA = null
process.on('uncaughtException', async (e) => { console.log('FAILED:', e.message.split('\n')[0]); console.log(JSON.stringify(R, null, 1)); await shotA?.screenshot({ path: '/private/tmp/claude-501/s/595686217560/scratchpad/pushfail.png' }).catch(() => {}); process.exit(1) })
const prep = async (p, name) => {
  p.on('pageerror', (e) => errs.push(name + ': ' + e.message))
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
const until = (u, fn, arg, ms = 30000) => u.p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false)

const ctxA = await chromium.launchPersistentContext(mkdtempSync(tmpdir() + '/opn-a-'), { executablePath: CHROME, headless: true, args: ARGS, viewport: { width: 420, height: 860 }, permissions: ['camera', 'microphone', 'notifications'] })
const bB = await chromium.launch({ executablePath: CHROME, headless: true, args: ARGS })
const A = await prep(await ctxA.newPage(), 'ana')
shotA = A.p
const B = await prep(await (await bB.newContext({ viewport: { width: 420, height: 860 }, permissions: ['camera', 'microphone'] })).newPage(), 'ben')

// A turns notifications on from the chat card
await A.p.locator('nav').getByText('ZK Chat', { exact: true }).click(); await A.p.waitForTimeout(800)
R.autoSubscribed = (await A.p.getByRole('button', { name: 'Turn on notifications' }).count()) === 0 // permission already granted → app subscribes on start
if (!R.autoSubscribed) await A.p.getByRole('button', { name: 'Turn on notifications' }).click()
R.aPushOn = await until(A, () => !document.body.innerText.includes('Ring me when the app is closed'), null, 20000)

// B finds A, says hi, then calls and gives up → A's phone gets a push: "Missed call"
await B.p.locator('nav').getByText('ZK Chat', { exact: true }).click(); await B.p.waitForTimeout(800)
await B.p.getByRole('button', { name: '＋ Add person' }).click()
await B.p.getByRole('textbox', { name: 'Their handle' }).fill(A.handle)
await B.p.getByRole('button', { name: 'Find', exact: true }).click(); await B.p.waitForTimeout(1200)
await B.p.getByRole('button', { name: 'Message', exact: true }).click(); await B.p.waitForTimeout(1500)
await B.p.getByRole('textbox', { name: 'Encrypted message' }).fill('ping'); await B.p.getByRole('button', { name: 'Send', exact: true }).click()
await B.p.waitForTimeout(1500)
// the message push arrives too, but A's app is visible → the service worker stays quiet for messages / ringing
await B.p.getByRole('button', { name: /^Call (?!back)/ }).first().click(); await B.p.getByRole('menuitem', { name: `Voice call ${A.handle}` }).click()
await B.p.waitForTimeout(3500)
await B.p.getByRole('button', { name: 'End', exact: true }).click()
const notes = () => A.p.evaluate(async () => ((await (await navigator.serviceWorker.getRegistration())?.getNotifications()) ?? []).map((n) => ({ title: n.title, body: n.body, tag: n.tag, url: n.data?.url })))
R.aNotification = false
for (let i = 0; i < 30 && !R.aNotification; i++) {
  await A.p.waitForTimeout(1000)
  R.aNotification = (await notes()).some((n) => /Missed call/.test(n.body))
}
R.notes = await notes()

console.log(JSON.stringify(R, null, 1))
console.log('errors:', errs)
await ctxA.close(); await bB.close()
