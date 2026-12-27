// Host edits an event (place + time) after a guest registered: prefilled sheet, saved changes, guests notified,
// ticket picture re-rendered. Local stack (wrangler dev :8787 + Vite :4701). Usage: node e2e/event-edit-live.mjs
import { chromium } from 'playwright-core'
const URL_ = 'http://localhost:4701', API = 'http://localhost:8787'
const errs = [], R = {}
let H0 = null
process.on('uncaughtException', async (e) => { console.log('FAILED:', e.message.split('\n')[0]); await H0?.screenshot({ path: '/private/tmp/claude-501/s/595686217560/scratchpad/editfail.png' }).catch(() => {}); console.log(JSON.stringify(R, null, 1)); console.log('errors:', errs); process.exit(1) })
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const open = async (name) => {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } })
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(name + ': ' + e.message))
  await p.addInitScript(() => { sessionStorage.setItem('opinion:splash', '1'); sessionStorage.setItem('opinion:entered', '1'); localStorage.setItem('opinion:entered', '1') })
  await p.goto(URL_); await p.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 })
  await p.evaluate(async ([n, api]) => {
    const j = (u, body) => fetch(api + u, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
    const e = `${n}${Date.now()}@example.com`
    const s = await j('/api/auth/email/start', { email: e, intent: 'signup' })
    await j('/api/auth/email/verify', { email: e, code: s.devCode })
  }, [name, API])
  await p.reload(); await p.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 }); await p.waitForTimeout(2500)
  return p
}
const H = await open('host'), G = await open('guest')
H0 = H

// host creates an event through the real sheet (design + 3 uploads)
await H.locator('nav').getByText('Events', { exact: true }).click(); await H.waitForTimeout(600)
await H.getByRole('button', { name: 'Create', exact: true }).click(); await H.waitForTimeout(600)
await H.getByRole('textbox', { name: 'Event name' }).fill('Rooftop Sessions')
await H.getByText('Add Event Location').click()
await H.getByRole('textbox', { name: 'Event location' }).fill('44.81585, 20.46014'); await H.keyboard.press('Enter'); await H.waitForTimeout(2500)
await H.getByRole('button', { name: 'Create Event' }).click()
await H.waitForTimeout(4000)
const ev0 = await H.evaluate(async (api) => (await fetch(api + '/api/events/mine', { credentials: 'include' }).then((r) => r.json())).events.find((e) => e.title === 'Rooftop Sessions'), API)
R.created = !!ev0?.id
// guest registers (gets a ticket)
R.guestGoing = (await G.evaluate(async ([api, id]) => (await fetch(`${api}/api/events/${id}/rsvp`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ going: true }) }).then((r) => r.json())).status, [API, ev0.id]))
const art0 = (await (await fetch(`${API}/api/tickets/art/${ev0.id}.png`)).arrayBuffer()).byteLength

// host: event page → Edit event → sheet prefilled
R.editButton = await H.getByRole('button', { name: /Edit event/ }).count()
await H.getByRole('button', { name: /Edit event/ }).click(); await H.waitForTimeout(800)
R.prefilledTitle = await H.getByRole('textbox', { name: 'Event name' }).inputValue()
R.keepsDesign = await H.getByRole('button', { name: 'Change ticket design' }).count()
R.notifySwitchOn = await H.getByRole('switch', { name: 'Email guests about changes' }).getAttribute('aria-checked')
// change place (new coordinates) and start one hour later
await H.getByRole('dialog', { name: 'Edit event' }).getByRole('button', { name: /Trg republike|Pinned location/ }).first().click()
await H.getByRole('textbox', { name: 'Event location' }).fill('44.78345, 20.46480'); await H.keyboard.press('Enter'); await H.waitForTimeout(2500)
const t = await H.getByRole('textbox', { name: 'Event name' }).evaluate(() => 0)
const startEnd = await H.evaluate(() => [...document.querySelectorAll('input[type=time]')].map((i) => i.value))
const bump = (v) => { const [h, m] = v.split(':').map(Number); return `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}` }
await H.locator('input[aria-label="Start time"]').fill('18:00')
await H.locator('input[aria-label="End time"]').fill('20:00')
await H.getByRole('button', { name: 'Save changes' }).click()
R.savedToast = await H.waitForFunction(() => /guests were emailed|Event updated/.test(document.body.innerText), null, { timeout: 15000 }).then(() => true).catch(() => false)
R.toastText = await H.evaluate(() => (document.body.innerText.match(/Saved · guests were emailed about the change|Event updated/) ?? [''])[0])
const ev1 = await H.evaluate(async ([api, id]) => (await fetch(`${api}/api/events/${id}`, { credentials: 'include' }).then((r) => r.json())).event, [API, ev0.id])
R.venueChanged = ev0.venue !== ev1.venue || ev0.lat !== ev1.lat
R.venue = `${ev0.venue} → ${ev1.venue}`
R.newTime = new Date(ev1.startsAt).toTimeString().slice(0, 5) + '–' + new Date(ev1.endsAt).toTimeString().slice(0, 5)
R.designKept = ev0.coverUrl === ev1.coverUrl && ev0.bodyUrl === ev1.bodyUrl
const art1 = (await (await fetch(`${API}/api/tickets/art/${ev0.id}.png`)).arrayBuffer()).byteLength
R.ticketPictureRedrawn = art0 !== art1
R.pageShowsNewPlace = await H.getByText(ev1.venue).count()
await H.screenshot({ path: new URL('./shots/event-edited.png', import.meta.url).pathname })
console.log(JSON.stringify(R, null, 1))
console.log('errors:', errs)
await b.close()
