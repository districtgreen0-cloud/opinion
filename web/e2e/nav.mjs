// Location cube (real GPS), camera cube, navigation (route, HUD, modes, GPS walk along the route, reroute, arrival). Usage: node e2e/nav.mjs [url]
import { chromium, webkit, devices } from 'playwright-core'
const URL_ = process.argv[2] ?? 'http://localhost:4702'
const OUT = new URL('./shots/', import.meta.url).pathname
const errs = [], R = {}
const init = () => { sessionStorage.setItem('opinion:splash', '1'); sessionStorage.setItem('opinion:entered', '1') }
const HOME = { latitude: 51.5108, longitude: -0.1172 } // Somerset House
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, geolocation: HOME, permissions: ['geolocation', 'camera'] })
const p = await ctx.newPage()
p.on('pageerror', (e) => errs.push(e.message))
await p.addInitScript(init)
await p.goto(URL_); await p.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 }); await p.evaluate(() => { const s = window.__store?.getState(); if (s && !s.entered) s.openCity(s.city) }); await p.waitForTimeout(2500) /* app opens on the world map; these checks need a city */; await p.waitForTimeout(3000)
// 📍
await p.getByRole('button', { name: 'Turn on location' }).click(); await p.waitForTimeout(3000)
R.locOn = await p.getByRole('button', { name: /Location on/ }).count()
R.center = await p.evaluate(() => { const c = window.__map.getCenter(); return [+c.lng.toFixed(4), +c.lat.toFixed(4)] })
// 📷
await p.getByRole('button', { name: 'Capture a memory here' }).click(); await p.waitForTimeout(2500)
R.cameraOpen = await p.getByRole('dialog', { name: 'Capture a memory' }).count()
R.hexTab = await p.locator('section [role=tab][aria-selected=true]').innerText().catch(() => '')
await p.getByRole('button', { name: 'Close camera' }).click(); await p.waitForTimeout(300)
await p.locator('section').first().getByRole('button', { name: 'Close' }).first().click(); await p.waitForTimeout(500)
// 🧭 navigate to Trafalgar Square
await p.evaluate(() => window.__map.jumpTo({ center: [-0.1280, 51.5080], zoom: 16.5, pitch: 0, bearing: 0 })); await p.waitForTimeout(1500)
const [x, y] = await p.evaluate(() => { const q = window.__map.project([-0.1280, 51.5080]); return [q.x, q.y] })
await p.mouse.click(x, y); await p.waitForTimeout(800)
await p.locator('section').first().getByRole('button', { name: 'Navigate here' }).click(); await p.waitForTimeout(5000)
R.routePts = await p.evaluate(() => window.__map.getSource('nav-route').serialize().data?.features?.[0]?.geometry?.coordinates?.length ?? 0)
R.hud = (await p.locator('text=/^→ /').first().innerText().catch(() => '')).slice(0, 60)
R.next = (await p.locator('.num.text-\\[24px\\]').first().innerText().catch(() => '')) + ' · ' + (await p.locator('.num.text-\\[24px\\] + div').first().innerText().catch(() => ''))
await p.getByRole('button', { name: 'Steps' }).click(); await p.waitForTimeout(500)
R.steps = await p.locator('ol li').count()
R.firstSteps = await p.locator('ol li').allInnerTexts().then((a) => a.slice(0, 4).map((t) => t.replace(/\n/g, ' | ')))
R.via = (await p.locator('text=/^via /').first().innerText().catch(() => '')).slice(0, 80)
await p.screenshot({ path: OUT + 'nav-route.png' })
await p.getByRole('button', { name: 'Ride a bike' }).click(); await p.waitForTimeout(4000)
R.bikeColor = await p.evaluate(() => window.__map.getPaintProperty('nav-line', 'line-color'))
const before = await p.evaluate(() => window.__map.getSource('nav-route').serialize().data?.features?.[0]?.geometry?.coordinates?.length ?? 0)
// walk: move the (fake) GPS along the real route and watch the HUD follow
const coords = await p.evaluate(() => window.__store.getState().nav.route.coords)
const nextText = () => p.locator('.num.text-\\[24px\\] + div').first().innerText().catch(() => '')
const firstNext = await nextText()
for (let i = 0; i < Math.floor(coords.length * 0.6); i += Math.max(1, Math.floor(coords.length / 25))) {
  await ctx.setGeolocation({ latitude: coords[i][1], longitude: coords[i][0], accuracy: 8 }); await p.waitForTimeout(350)
}
await p.waitForTimeout(1500)
const after = await p.evaluate(() => window.__map.getSource('nav-route').serialize().data?.features?.[0]?.geometry?.coordinates?.length ?? 0)
R.walkShrinks = [before, after]
R.nextChanged = [firstNext, await nextText()]
R.pitch = await p.evaluate(() => Math.round(window.__map.getPitch()))
await p.screenshot({ path: OUT + 'nav-walk.png' })
// step 150 m off the route twice → reroute
const routeBefore = await p.evaluate(() => window.__store.getState().nav.route)
const off = { latitude: 51.5138, longitude: -0.1235, accuracy: 8 }
await ctx.setGeolocation(off); await p.waitForTimeout(13000)
await ctx.setGeolocation({ ...off, latitude: off.latitude + 0.0001 }); await p.waitForTimeout(1200)
await ctx.setGeolocation({ ...off, latitude: off.latitude + 0.0002 }); await p.waitForTimeout(5000)
R.rerouted = await p.evaluate((r) => { const n = window.__store.getState().nav; return !!n?.route && n.route !== r }, routeBefore).catch(() => false)
// arrive
const dest = await p.evaluate(() => window.__store.getState().nav?.dest)
await ctx.setGeolocation({ latitude: dest[1], longitude: dest[0], accuracy: 5 }); await p.waitForTimeout(3000)
R.arrived = await p.evaluate(() => window.__store.getState().nav === null)
R.noSimButton = (await p.getByRole('button', { name: '▶' }).count()) === 0
// 🧭 Where to? search
await p.getByRole('button', { name: 'Navigate: where to?' }).click(); await p.waitForTimeout(500)
await p.getByRole('textbox', { name: 'Destination' }).fill('British Museum'); await p.waitForTimeout(3500)
R.searchResults = await p.getByRole('dialog', { name: 'Where to?' }).locator('li').count()
R.firstResult = (await p.getByRole('dialog', { name: 'Where to?' }).locator('li').first().innerText().catch(() => '')).replace(/\n/g, ' | ')
await p.screenshot({ path: OUT + 'nav-search.png' })
await p.getByRole('dialog', { name: 'Where to?' }).locator('li button').first().click(); await p.waitForTimeout(5000)
R.searchNav = (await p.locator('text=/^→ /').first().innerText().catch(() => '')).slice(0, 60)
R.searchRoutePts = await p.evaluate(() => window.__map.getSource('nav-route').serialize().data?.features?.[0]?.geometry?.coordinates?.length ?? 0)
await p.screenshot({ path: OUT + 'nav-search-route.png' })
await p.getByRole('button', { name: 'End', exact: true }).click(); await p.waitForTimeout(500)
console.log(JSON.stringify({ R, errs }, null, 1))
await b.close()
const w = await webkit.launch()
const mctx = await w.newContext({ ...devices['iPhone 15'], geolocation: HOME, permissions: ['geolocation'] })
const m = await mctx.newPage()
m.on('pageerror', (e) => errs.push('iphone ' + e.message))
await m.addInitScript(init)
await m.goto(URL_); await m.waitForFunction(() => window.__map?.loaded(), null, { timeout: 120000 }); await m.evaluate(() => { const s = window.__store?.getState(); if (s && !s.entered) s.openCity(s.city) }); await m.waitForTimeout(2500) /* app opens on the world map; these checks need a city */; await m.waitForTimeout(3000)
await m.screenshot({ path: OUT + 'nav-iphone-controls.png' })
await m.getByRole('button', { name: 'Turn on location' }).click(); await m.waitForTimeout(3000)
await m.evaluate(() => window.__map.jumpTo({ center: [-0.1280, 51.5080], zoom: 16.5, pitch: 0 })); await m.waitForTimeout(1500)
const [mx, my] = await m.evaluate(() => { const q = window.__map.project([-0.1280, 51.5080]); return [q.x, q.y] })
await m.mouse.click(mx, my); await m.waitForTimeout(800)
await m.locator('section').first().getByRole('button', { name: 'Navigate here' }).click(); await m.waitForTimeout(6000)
await m.screenshot({ path: OUT + 'nav-iphone.png' })
console.log('iphone errs', JSON.stringify(errs))
await w.close()
