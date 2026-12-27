/**
 * Web Push (calls ringing + messages + missed calls when the app is closed). Standards only, no third party:
 *   VAPID (RFC 8292) — ES256 JWT signed with VAPID_PRIVATE, so push services know the sender
 *   aes128gcm (RFC 8291) — payload encrypted for the browser's push key; the push service (Google / Apple / Mozilla)
 *                          can't read it either
 * Payloads carry metadata only (who, which room, call or message) — never message text: ZK Chat content stays
 * end-to-end encrypted and the relay can't read it anyway.
 *
 *   GET  /api/push/key           → { key } VAPID public key (applicationServerKey)
 *   POST /api/push/subscribe     signed in · { fp, sub: { endpoint, keys: { p256dh, auth } } }
 *   POST /api/push/unsubscribe   { endpoint }
 */
import { getAccount } from "./auth";
import { err, json, readJson } from "./http";

declare global {
  interface Env {
    VAPID_PUBLIC?: string; // base64url, uncompressed P-256 point (65 bytes)
    VAPID_PRIVATE?: string; // base64url, private scalar d (32 bytes)
    VAPID_SUBJECT?: string;
  }
}

const te = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]!);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};
const cat = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const B64U = /^[A-Za-z0-9_-]+$/;
const FP_RE = /^[0-9a-f]{64}$/;

export const pushConfigured = (env: Env) => !!(env.VAPID_PUBLIC && env.VAPID_PRIVATE);

// ── VAPID
let vapidKey: { pub: string; key: Promise<CryptoKey> } | null = null;
function signingKey(env: Env) {
  if (vapidKey && vapidKey.pub === env.VAPID_PUBLIC) return vapidKey.key;
  const raw = unb64u(env.VAPID_PUBLIC!);
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33, 65)), d: env.VAPID_PRIVATE!, ext: false };
  const key = crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  vapidKey = { pub: env.VAPID_PUBLIC!, key };
  return key;
}
async function vapidAuth(env: Env, endpoint: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "https://useopinion.io" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(env), te.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

// ── RFC 8291 payload encryption (aes128gcm, one record)
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
export async function encryptPayload(p256dh: string, auth: string, plaintext: Uint8Array): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const as = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", as.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(plaintext, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

type Sub = { endpoint: string; p256dh: string; auth: string };
export type PushPayload = { t: "call" | "end" | "msg" | "missed" | "test"; title: string; body: string; tag: string; url: string; video?: boolean };

async function sendOne(env: Env, s: Sub, payload: PushPayload, ttl: number, urgency: "high" | "normal"): Promise<number> {
  const res = await sendRaw(env, s, payload, ttl, urgency);
  if (res.status >= 300) console.error(JSON.stringify({ msg: "push_status", status: res.status, host: new URL(s.endpoint).host, reason: (await res.text().catch(() => "")).slice(0, 200) }));
  return res.status;
}
async function sendRaw(env: Env, s: Sub, payload: PushPayload, ttl: number, urgency: "high" | "normal"): Promise<Response> {
  const body = await encryptPayload(s.p256dh, s.auth, te.encode(JSON.stringify(payload)));
  const r = await fetch(s.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuth(env, s.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Urgency: urgency,
    },
    body,
  });
  return r;
}

/** Push to every device subscribed for these chat identities. Dead subscriptions are removed. Never throws. */
export async function pushTo(env: Env, fps: string[], payload: PushPayload, opts: { ttl: number; urgency: "high" | "normal" }): Promise<number> {
  if (!pushConfigured(env) || !fps.length) return 0;
  try {
    const marks = fps.map(() => "?").join(",");
    const { results } = await env.DB.prepare(`SELECT endpoint, p256dh, auth FROM push_subs WHERE fp IN (${marks}) LIMIT 40`).bind(...fps).all<Sub>();
    let ok = 0;
    await Promise.all(
      results.map(async (s) => {
        try {
          const st = await sendOne(env, s, payload, opts.ttl, opts.urgency);
          if (st === 404 || st === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
          else if (st < 300) ok++;
          else console.error(JSON.stringify({ msg: "push_rejected", status: st, host: new URL(s.endpoint).host }));
        } catch (e) {
          console.error(JSON.stringify({ msg: "push_failed", error: String(e) }));
        }
      }),
    );
    return ok;
  } catch (e) {
    console.error(JSON.stringify({ msg: "push_lookup_failed", error: String(e) }));
    return 0;
  }
}

const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.apple\.com|mozilla\.com|mozaws\.net|notify\.windows\.com)$/;

export async function handlePush(req: Request, env: Env, path: string, m: string): Promise<Response | null> {
  if (!path.startsWith("/api/push/")) return null;
  if (path === "/api/push/key" && m === "GET") return pushConfigured(env) ? json(req, { key: env.VAPID_PUBLIC }) : err(req, "push_not_configured", 501);

  if (path === "/api/push/subscribe" && m === "POST") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const b = await readJson(req);
    const sub = b?.sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
    const fp = b?.fp;
    if (typeof fp !== "string" || !FP_RE.test(fp)) return err(req, "invalid", 400, { field: "fp" });
    const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
    let host = "";
    try {
      const u = new URL(endpoint);
      host = u.protocol === "https:" ? u.hostname : "";
    } catch {
      /* invalid */
    }
    // only real browser push services (no pushing our VAPID token to arbitrary URLs)
    if (!host || !PUSH_HOSTS.test(host) || endpoint.length > 600) return err(req, "invalid", 400, { field: "endpoint" });
    const p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
    if (typeof p256dh !== "string" || !B64U.test(p256dh) || p256dh.length !== 87 || typeof auth !== "string" || !B64U.test(auth) || auth.length < 16 || auth.length > 32) return err(req, "invalid", 400, { field: "keys" });
    // the chat identity must belong to this account
    const owner = await env.DB.prepare("SELECT account_id FROM zk_keys WHERE fp = ?").bind(fp).first<{ account_id: string | null }>();
    if (!owner || owner.account_id !== acc.id) return err(req, "forbidden", 403);
    await env.DB.prepare(
      "INSERT INTO push_subs (endpoint, fp, account_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET fp = excluded.fp, account_id = excluded.account_id, p256dh = excluded.p256dh, auth = excluded.auth",
    ).bind(endpoint, fp, acc.id, p256dh, auth, Date.now()).run();
    return json(req, { ok: true });
  }

  // the account's own devices: send a test notification and report what each push service answered
  if (path === "/api/push/test" && m === "POST") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    if (!pushConfigured(env)) return err(req, "push_not_configured", 501);
    const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE account_id = ? ORDER BY created_at DESC LIMIT 10").bind(acc.id).all<Sub>();
    const out: { service: string; status: number | string }[] = [];
    for (const s of results) {
      const service = new URL(s.endpoint).hostname.includes("apple") ? "Apple" : new URL(s.endpoint).hostname.includes("google") ? "Google" : new URL(s.endpoint).hostname;
      try {
        const st = await sendOne(env, s, { t: "test", title: "OPINION", body: "Test notification · calls and messages will look like this", tag: "test", url: "/" }, 600, "high");
        if (st === 404 || st === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
        out.push({ service, status: st });
      } catch (e) {
        out.push({ service, status: String(e).slice(0, 80) });
      }
    }
    console.log(JSON.stringify({ msg: "push_test", account: acc.id, results: out }));
    return json(req, { results: out });
  }

  if (path === "/api/push/unsubscribe" && m === "POST") {
    const b = await readJson(req);
    if (typeof b?.endpoint === "string") await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(b.endpoint).run();
    return json(req, { ok: true });
  }
  return err(req, "not_found", 404);
}
