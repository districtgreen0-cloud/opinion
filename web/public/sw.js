/* OPINION service worker: push notifications only (no offline caching — the app is always fresh from the network).
 * Pushes carry metadata only (who / which room / call or message); chat content stays end-to-end encrypted.
 *
 * Rule from Apple (and Chrome): every push MUST show a notification, or the browser revokes the subscription after a
 * few "silent" pushes. So we always call showNotification — when the app is already open on screen we show it
 * silently and close it right away (the app rings / toasts by itself). */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

const visibleClient = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.visibilityState === 'visible')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const closeTag = async (tag) => {
  for (const n of await self.registration.getNotifications({ tag })) n.close()
}

self.addEventListener('push', (e) => {
  let d = {}
  try {
    d = e.data ? e.data.json() : {}
  } catch {
    d = {}
  }
  e.waitUntil(
    (async () => {
      const tag = d.tag || 'opinion'
      const call = d.t === 'call'
      if (d.t === 'end') {
        // answered / finished: replace the ringing notification quietly, then clear it
        await self.registration.showNotification('Call ended', { tag, silent: true, icon: '/icon-192.png', badge: '/badge-96.png', data: { url: d.url || '/' } })
        await wait(1500)
        return closeTag(tag)
      }
      const onScreen = (call || d.t === 'msg') && (await visibleClient())
      await self.registration.showNotification(d.title || 'OPINION', {
        body: d.body || '',
        tag,
        renotify: !onScreen, // each ring push alerts again (sound + vibration) → the phone "rings"
        silent: !!onScreen,
        icon: '/icon-192.png',
        badge: '/badge-96.png', // Android status bar: white glyph on transparent
        data: { url: d.url || '/' },
        requireInteraction: call && !onScreen,
        vibrate: call ? [800, 400, 800, 400, 800] : [150, 80, 150],
        actions: call ? [{ action: 'answer', title: d.video ? 'Answer video' : 'Answer' }, { action: 'dismiss', title: 'Dismiss' }] : [],
        timestamp: Date.now(),
      })
      if (onScreen) {
        await wait(300)
        await closeTag(tag)
      }
    })(),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  if (e.action === 'dismiss') return
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const w = wins.find((c) => new URL(c.url).origin === self.location.origin)
      if (w) {
        w.postMessage({ type: 'opinion:open', url })
        return w.focus()
      }
      return self.clients.openWindow(url)
    })(),
  )
})
