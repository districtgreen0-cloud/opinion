// Minimal in-memory Supabase Storage stand-in for local live tests (photos, event ticket art).
// Usage: node e2e/fake-supabase.mjs   then
//   cd worker && npx wrangler dev --port 8787 --var SUPABASE_URL:http://localhost:8899 --var SUPABASE_SERVICE_KEY:test-secret
// GET /_log lists the requests it saw.
import http from 'node:http'
const KEY = 'test-secret'
const buckets = new Set(), objs = new Map(), log = []
http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const authed = req.headers.apikey === KEY && req.headers.authorization === `Bearer ${KEY}`
  log.push(`${req.method} ${p} ${authed ? 'auth' : 'NOAUTH'} ${body.length}`)
  const send = (s, b, h = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(Buffer.isBuffer(b) || typeof b === 'string' ? b : JSON.stringify(b)) }
  if (p === '/_log') return send(200, { log, buckets: [...buckets], keys: [...objs.keys()] })
  if (!authed) return send(401, { message: 'unauthorized' })
  if (p === '/storage/v1/bucket' && req.method === 'POST') {
    const j = JSON.parse(body)
    if (buckets.has(j.id)) return send(409, { message: 'already exists' })
    buckets.add(j.id)
    return send(200, { name: j.id })
  }
  let m = p.match(/^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/)
  if (m && req.method === 'GET') {
    const o = objs.get(m[1] + '/' + m[2])
    return o ? send(200, o.b, { 'content-type': o.t, etag: '"e1"' }) : send(400, { statusCode: '404', message: 'Object not found' })
  }
  m = p.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/)
  if (m && req.method === 'POST') {
    if (!buckets.has(m[1])) return send(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' })
    objs.set(m[1] + '/' + m[2], { b: body, t: req.headers['content-type'] })
    return send(200, { Key: m[1] + '/' + m[2] })
  }
  m = p.match(/^\/storage\/v1\/object\/([^/]+)$/)
  if (m && req.method === 'DELETE') {
    for (const k of JSON.parse(body).prefixes) objs.delete(m[1] + '/' + k)
    return send(200, [])
  }
  send(404, { message: 'nope' })
}).listen(8899, () => console.log('fake supabase storage on :8899'))
