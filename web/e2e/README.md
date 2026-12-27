# OPINION end-to-end tests

Playwright-core scripts driving the system Chrome (and WebKit for the iPhone checks). Each prints a JSON result.

## Demo tests (no backend)

Build and serve the demo bundle on port 4702 (`opinion-build` in `~/.claude/launch.json`, or
`cd web && npx vite build && npx vite preview --port 4702`), then:

```bash
node e2e/smoke.mjs            # every main function once; "fails": [] means green
node e2e/<name>.mjs [url]     # auth cards cards-rs earn entry events-tab feeds guard iphone logout london
                              # memories nav nowebgl profile rome sf signin solflare sports station theme world zk-chat zoomrail
```

The app opens on the world map every visit, so tests that need a city call `window.__store.getState().openCity(...)` first.

## Live tests (real Worker)

```bash
node e2e/fake-supabase.mjs                                   # image storage stand-in on :8899
cd worker && npx wrangler dev --port 8787 --var SUPABASE_URL:http://localhost:8899 --var SUPABASE_SERVICE_KEY:test-secret
cd web && VITE_API_URL=http://localhost:8787 npx vite --port 4701   # "opinion-live"
export TOKEN=$(grep '^ADMIN_TOKEN=' worker/.dev.vars | cut -d= -f2-)  # draw, first-opinion, rename-delete
node e2e/chat-live.mjs   # also: call-live group-call-live call-history-live event-edit-live first-opinion friends rename-delete draw push-live
```

`push-live` sends a real push through Google's service; rerun once if the first try times out.
