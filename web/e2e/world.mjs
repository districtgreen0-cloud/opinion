// First page: choropleth world + capitals; tap a capital; search; empty new city.
import { chromium } from 'playwright-core'
const OUT = new URL('./shots/', import.meta.url).pathname
const URL_ = process.argv[2] ?? 'http://localhost:4702'
const errs = [], R = {}
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] })
for (const [name, vp] of [['desk', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  const c = await b.newContext({ viewport: vp })
  const p = await c.newPage()
  p.on('pageerror', (e) => errs.push(e.message))
  await p.addInitScript(() => sessionStorage.setItem('opinion:splash', '1'))
  await p.goto(URL_); await p.waitForFunction(() => window.__map?.loaded() && window.__map.getLayer('capital-dot'), null, { timeout: 120000 }); await p.waitForTimeout(3500)
  await p.screenshot({ path: `${OUT}world-${name}.png` })
  R[name] = await p.evaluate(() => { const m = window.__map; return { dots: m.queryRenderedFeatures({ layers: ['capital-dot'] }).length, names: m.queryRenderedFeatures({ layers: ['capital-name'] }).length, zoom: +m.getZoom().toFixed(2) } })
  if (name === 'desk') {
    const box = p.getByRole('textbox', { name: 'Search cities, places or coordinates' })
    await box.fill('Bratis'); await p.waitForTimeout(1500)
    R.search = await p.getByRole('listbox', { name: 'Search results' }).innerText().catch((e) => String(e).slice(0, 80))
    await p.screenshot({ path: `${OUT}world-search.png` })
    await p.getByRole('listbox', { name: 'Search results' }).getByRole('button', { name: /Bratislava/ }).first().click(); await p.waitForTimeout(1500)
    R.fly = await p.locator('.fly-n').innerText().catch(() => '')
    await p.screenshot({ path: `${OUT}world-fly.png` })
    await p.waitForTimeout(6000)
    R.bratislava = await p.evaluate(() => +window.__map.getZoom().toFixed(1))
    R.cityButton = await p.getByRole('button', { name: /Bratislava/ }).count()
    // back to the world, then tap Paris on the map
    await p.evaluate(() => window.__store.getState().goWorld()); await p.waitForTimeout(5000)
    await p.evaluate(() => window.__map.jumpTo({ center: [2.35, 48.86], zoom: 4 })); await p.waitForTimeout(1200)
    const f = await p.evaluate(() => { const m = window.__map; const c = m.queryRenderedFeatures({ layers: ['capital-dot'] }).find((x) => x.properties.n === 'Paris'); if (!c) return null; const q = m.project(c.geometry.coordinates); return [q.x, q.y] })
    if (f) { await p.mouse.click(f[0], f[1]); await p.waitForTimeout(8000) }
    await p.screenshot({ path: `${OUT}world-paris.png` })
    R.paris = await p.evaluate(() => ({ zoom: +window.__map.getZoom().toFixed(1), entered: window.__store.getState().entered, city: window.__store.getState().city.name }))
  }
  await c.close()
}
console.log(JSON.stringify({ R, errs }, null, 1)); await b.close()
