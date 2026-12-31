/**
 * ============================================================================================
 *  ZERO-KNOWLEDGE (END-TO-END ENCRYPTED) CHAT RELAY
 * ============================================================================================
 *  This relay is zero-knowledge: it NEVER sees plaintext or private keys. It stores and forwards
 *  only opaque ciphertext envelopes (iv + ct, base64url) and PUBLIC keys. Room keys are wrapped
 *  client-side for each member (ZkWrapped) before upload; the server cannot unwrap them. Room names
 *  for groups may be client-encrypted and are treated as opaque strings.
 *
 *  What the server DOES know (metadata): public keys + handles/avatars, which fps belong to which
 *  room, who (fp) sent an envelope and when, ciphertext sizes, and client IPs (rate limiting only).
 *
 *  Membership is ADVISORY. Requests are not authenticated: anyone who knows an fp can claim it in
 *  `by` / `from`. This keeps the relay simple, and confidentiality is unaffected (non-members cannot
 *  decrypt), but a real deployment MUST require a signature from the member's identity key on every
 *  request (e.g. ECDSA over method+path+body+timestamp, verified against the pub key in zk_keys) so
 *  only the genuine member can post / only the genuine admin can change a room. That is the NEXT
 *  HARDENING STEP; it is intentionally not implemented here.
 *
 *  Layout: public key directory in D1 (zk_keys), membership index in D1 (zk_room_members, for
 *  "rooms of fp"), and one SQLite-backed Durable Object per room (ZkRoom) holding the room record,
 *  the last 500 envelopes and the hibernating WebSockets for fan-out.
 * ============================================================================================
 */
import { DurableObject } from "cloudflare:workers";
import { getAccount } from "./auth";
import { clean, err, json, readJson, str } from "./http";
import type { ZkEnvelope, ZkKey, ZkRoom as ZkRoomRecord, ZkWrapped } from "./types";
import { pushTo, type PushPayload } from "./push";

declare global {
  interface Env {
    /** Cloudflare Realtime TURN key (dashboard → Realtime → TURN). Without it calls use STUN only. */
    TURN_KEY_ID?: string;
    TURN_KEY_API_TOKEN?: string;
  }
}

const FP_RE = /^[0-9a-f]{64}$/;
const B64U_RE = /^[A-Za-z0-9_-]+$/;
const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ENV_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const COORD_LEN = 43; // 32 bytes base64url, P-256 x / y
const IV_LEN = 16; // 12 bytes base64url
const MAX_CT = 16 * 1024;
const MAX_WRAPPED_CT = 512;
const MAX_MEMBERS = 50;
const MAX_NAME = 200;
const KEEP = 500;
const PAGE = 200;
const RATE_LIMIT = 30; // messages
const RATE_WINDOW_MS = 60_000; // per minute, per IP, per room
const MAX_ROOM_BODY = 64 * 1024;
const MAX_MSG_BODY = 32 * 1024;
const SIGNAL_LIMIT = 240; // call signals (offer / answer / ICE candidates) per minute, per IP, per room
const SIG_WINDOW_MS = 5 * 60_000; // signed requests must be this fresh

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isB64u = (v: unknown, len?: number, max?: number): v is string =>
  typeof v === "string" && v.length > 0 && B64U_RE.test(v) && (len === undefined || v.length === len) && (max === undefined || v.length <= max);

async function fingerprint(x: string, y: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${x}.${y}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- request signing ----------
// Each identity has an ECDSA P-256 signing key next to its ECDH key. Mutating requests carry
//   X-ZK-Fp: fp · X-ZK-Ts: ms · X-ZK-Sig: base64url(P1363 r||s) over `${METHOD} ${path}\n${ts}\n${body}`
// Once an fp has a sig_pub, unsigned or badly signed requests as that fp are refused. Keys registered before
// signing existed (no sig_pub yet) are still accepted until their device opens chat and uploads one.

const unb64u = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const isSigPub = (v: unknown): v is { x: string; y: string } => isObj(v) && v.kty === "EC" && v.crv === "P-256" && isB64u(v.x, COORD_LEN) && isB64u(v.y, COORD_LEN);

/** null when the request may act as `fp`, else the error to return. */
export async function checkSig(req: Request, env: Env, fp: string, path: string, raw: string, now = Date.now()): Promise<string | null> {
  const row = await env.DB.prepare("SELECT sig_pub FROM zk_keys WHERE fp = ?").bind(fp).first<{ sig_pub: string | null }>();
  if (!row?.sig_pub) return null; // legacy key: no signing key registered yet
  const hFp = req.headers.get("X-ZK-Fp");
  const ts = Number(req.headers.get("X-ZK-Ts"));
  const sig = req.headers.get("X-ZK-Sig") ?? "";
  if (hFp !== fp || !Number.isFinite(ts) || Math.abs(now - ts) > SIG_WINDOW_MS || !B64U_RE.test(sig)) return "signature_required";
  try {
    const pub = JSON.parse(row.sig_pub) as { x: string; y: string };
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: pub.x, y: pub.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64u(sig), new TextEncoder().encode(`${req.method} ${path}\n${ts}\n${raw}`));
    if (!ok) return "bad_signature";
  } catch {
    return "bad_signature";
  }
  // replay guard (verify/OpinionVerify/ZkChat/Replay.lean): each signed request is accepted once
  const k = await sha256b64(`${fp}\n${req.method} ${path}\n${ts}\n${raw}`);
  const r = await env.DB.prepare("INSERT OR IGNORE INTO zk_seen (k, at) VALUES (?, ?)").bind(k, now).run();
  if (!r.meta.changes) return "replayed";
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM zk_seen WHERE at < ?").bind(now - 2 * SIG_WINDOW_MS).run();
  return null;
}
const sha256b64 = async (s: string) => {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return btoa(String.fromCharCode(...d));
};

/** Body text (for the signature) + parsed JSON object, or null. */
async function readRaw(req: Request, max: number): Promise<{ raw: string; body: Record<string, unknown> } | null> {
  if (Number(req.headers.get("Content-Length") ?? 0) > max) return null;
  try {
    const raw = await req.text();
    if (raw.length > max) return null;
    const v: unknown = JSON.parse(raw);
    return isObj(v) ? { raw, body: v } : null;
  } catch {
    return null;
  }
}

// ---------- room validation (pure) ----------

export type RoomResult = { ok: true; room: ZkRoomRecord } | { ok: false; status: number; error: string; field?: string };
const bad = (error: string, field?: string, status = 400): RoomResult => ({ ok: false, status, error, ...(field ? { field } : {}) });

/** Validates a posted room record against the stored one (null on create). Returns the normalized record to store. */
export function validateRoom(id: string, input: unknown, by: unknown, prev: ZkRoomRecord | null, now: number): RoomResult {
  if (!isObj(input)) return bad("invalid", "room");
  if (typeof by !== "string" || !FP_RE.test(by)) return bad("invalid", "by");
  if (input.id !== id) return bad("invalid", "id");
  if (input.kind !== "dm" && input.kind !== "group") return bad("invalid", "kind");
  const kind = input.kind;
  if (typeof input.name !== "string" || input.name.length > MAX_NAME) return bad("invalid", "name");
  if (typeof input.admin !== "string" || !FP_RE.test(input.admin)) return bad("invalid", "admin");
  const admin = input.admin;
  if (!Array.isArray(input.members) || input.members.length < 1 || input.members.length > MAX_MEMBERS) return bad("invalid", "members");
  const members: string[] = [];
  for (const m of input.members) {
    if (typeof m !== "string" || !FP_RE.test(m)) return bad("invalid", "members");
    if (!members.includes(m)) members.push(m);
  }
  if (members.length !== input.members.length) return bad("invalid", "members");
  if (kind === "dm" && members.length > 2) return bad("invalid", "members");
  if (!members.includes(admin)) return bad("invalid", "admin");
  if (typeof input.epoch !== "number" || !Number.isInteger(input.epoch) || input.epoch < 0 || input.epoch > 1_000_000) return bad("invalid", "epoch");
  const epoch = input.epoch;

  if (prev) {
    if (by !== prev.admin) return bad("forbidden", "by", 403);
    if (admin !== prev.admin || kind !== prev.kind) return bad("invalid", "admin");
    const same = members.length === prev.members.length && members.every((m) => prev.members.includes(m));
    if (same ? epoch !== prev.epoch : epoch !== prev.epoch + 1) return bad("invalid_epoch", "epoch");
  } else {
    if (by !== admin) return bad("forbidden", "by", 403);
  }

  if (!isObj(input.keys)) return bad("invalid", "keys");
  const keys: ZkRoomRecord["keys"] = {};
  const entries = Object.entries(input.keys);
  if (entries.length > 1001) return bad("invalid", "keys");
  for (const [e, v] of entries) {
    if (!/^\d{1,7}$/.test(e) || Number(e) > epoch || !isObj(v) || typeof v.by !== "string" || !FP_RE.test(v.by) || !isObj(v.to)) return bad("invalid", "keys");
    const to: Record<string, ZkWrapped> = {};
    const tos = Object.entries(v.to);
    if (tos.length > MAX_MEMBERS) return bad("invalid", "keys");
    for (const [fp, w] of tos) {
      if (!FP_RE.test(fp) || !isObj(w) || !isB64u(w.iv, IV_LEN) || !isB64u(w.ct, undefined, MAX_WRAPPED_CT)) return bad("invalid", "keys");
      to[fp] = { iv: w.iv, ct: w.ct as string };
    }
    keys[e] = { by: v.by, to };
  }
  const cur = keys[String(epoch)];
  if (!cur || !members.every((m) => cur.to[m])) return bad("missing_wrapped_key", "keys");
  if (!Object.keys(cur.to).every((fp) => members.includes(fp))) return bad("invalid", "keys"); // never wrap the new key for a non-member

  return { ok: true, room: { id, kind, name: input.name, members, admin, epoch, keys, updatedAt: now } };
}

// ---------- Durable Object ----------

interface MsgRow extends Record<string, SqlStorageValue> { id: string; from_fp: string; epoch: number; iv: string; ct: string; ts: number }
const toEnvelope = (room: string, r: MsgRow): ZkEnvelope => ({ id: r.id, room, from: r.from_fp, epoch: r.epoch, iv: r.iv, ct: r.ct, ts: r.ts });

export type PutResult = { ok: true; room: ZkRoomRecord } | { ok: false; status: number; error: string; field?: string };
export type PostResult =
  | { ok: true; envelope: ZkEnvelope }
  | { ok: false; status: number; error: string; field?: string; retryAfter?: number };

/** One Durable Object per room (idFromName(roomId)). Room record + last 500 envelopes + hibernating WebSocket fan-out. */
export class ZkRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS msgs (
          id TEXT PRIMARY KEY, from_fp TEXT NOT NULL, epoch INTEGER NOT NULL, iv TEXT NOT NULL, ct TEXT NOT NULL, ts INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_msgs_ts ON msgs (ts);
        CREATE TABLE IF NOT EXISTS rate (ip TEXT NOT NULL, ts INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_rate_ip ON rate (ip, ts);
      `);
    });
  }

  /** RPC: the stored room record, or null. */
  getRoom(): ZkRoomRecord | null {
    const row = this.ctx.storage.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'room'").toArray()[0];
    return row ? (JSON.parse(row.v) as ZkRoomRecord) : null;
  }

  /** RPC: create or update (rules in validateRoom). Broadcasts {type:'room'}. */
  putRoom(id: string, input: unknown, by: unknown): PutResult {
    const r = validateRoom(id, input, by, this.getRoom(), Date.now());
    if (!r.ok) return r;
    this.ctx.storage.sql.exec("INSERT INTO meta (k, v) VALUES ('room', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", JSON.stringify(r.room));
    this.broadcast({ type: "room", room: r.room });
    return r;
  }

  /** RPC: validate + store + broadcast an opaque envelope. */
  postMessage(id: string, input: unknown, ip: string): PostResult {
    const sql = this.ctx.storage.sql;
    const room = this.getRoom();
    if (!room) return { ok: false, status: 404, error: "not_found" };
    if (!isObj(input)) return { ok: false, status: 400, error: "invalid", field: "envelope" };
    const { from, epoch, iv, ct } = input;
    if (typeof from !== "string" || !FP_RE.test(from)) return { ok: false, status: 400, error: "invalid", field: "from" };
    if (!room.members.includes(from)) return { ok: false, status: 403, error: "not_a_member" };
    if (typeof epoch !== "number" || !Number.isInteger(epoch) || epoch < 0 || epoch > room.epoch) return { ok: false, status: 400, error: "invalid", field: "epoch" };
    // current key only (verify/OpinionVerify/ZkChat/Posts.lean): a removed member still holds old keys
    if (epoch !== room.epoch) return { ok: false, status: 409, error: "stale_epoch" };
    if (!isB64u(iv, IV_LEN)) return { ok: false, status: 400, error: "invalid", field: "iv" };
    if (!isB64u(ct, undefined, MAX_CT)) return { ok: false, status: 400, error: "invalid", field: "ct" };
    const eid = input.id === undefined ? crypto.randomUUID() : input.id;
    if (typeof eid !== "string" || !ENV_ID_RE.test(eid.replace(/-/g, "_"))) return { ok: false, status: 400, error: "invalid", field: "id" };
    if (sql.exec("SELECT 1 FROM msgs WHERE id = ?", eid).toArray().length) return { ok: false, status: 409, error: "duplicate" };

    const now = Date.now();
    sql.exec("DELETE FROM rate WHERE ts < ?", now - RATE_WINDOW_MS);
    const recent = sql.exec<{ n: number; oldest: number | null }>("SELECT COUNT(*) AS n, MIN(ts) AS oldest FROM rate WHERE ip = ? AND ts >= ?", ip, now - RATE_WINDOW_MS).one();
    if (recent.n >= RATE_LIMIT) {
      return { ok: false, status: 429, error: "rate_limited", retryAfter: Math.max(1, Math.ceil(((recent.oldest ?? now) + RATE_WINDOW_MS - now) / 1000)) };
    }
    sql.exec("INSERT INTO rate (ip, ts) VALUES (?, ?)", ip, now);

    // Server-assigned, strictly increasing ts so `?since=ts` paging never skips or repeats.
    const last = sql.exec<{ m: number | null }>("SELECT MAX(ts) AS m FROM msgs").one().m ?? 0;
    const ts = Math.max(now, last + 1);
    const envelope: ZkEnvelope = { id: eid, room: id, from, epoch, iv, ct, ts };
    sql.exec("INSERT INTO msgs (id, from_fp, epoch, iv, ct, ts) VALUES (?, ?, ?, ?, ?, ?)", eid, from, epoch, iv, ct, ts);
    sql.exec("DELETE FROM msgs WHERE id NOT IN (SELECT id FROM msgs ORDER BY ts DESC LIMIT ?)", KEEP);

    this.broadcast({ type: "msg", envelope });
    return { ok: true, envelope };
  }

  /** RPC: relay an encrypted call signal (invite / offer / answer / ICE / hang-up) to the room's sockets. Never stored. */
  signal(id: string, input: unknown, ip: string): PostResult {
    const sql = this.ctx.storage.sql;
    const room = this.getRoom();
    if (!room) return { ok: false, status: 404, error: "not_found" };
    if (!isObj(input)) return { ok: false, status: 400, error: "invalid", field: "envelope" };
    const { from, epoch, iv, ct } = input;
    if (typeof from !== "string" || !FP_RE.test(from)) return { ok: false, status: 400, error: "invalid", field: "from" };
    if (!room.members.includes(from)) return { ok: false, status: 403, error: "not_a_member" };
    if (typeof epoch !== "number" || !Number.isInteger(epoch) || epoch < 0 || epoch > room.epoch) return { ok: false, status: 400, error: "invalid", field: "epoch" };
    // current key only (verify/OpinionVerify/ZkChat/Posts.lean): a removed member still holds old keys
    if (epoch !== room.epoch) return { ok: false, status: 409, error: "stale_epoch" };
    if (!isB64u(iv, IV_LEN)) return { ok: false, status: 400, error: "invalid", field: "iv" };
    if (!isB64u(ct, undefined, MAX_CT)) return { ok: false, status: 400, error: "invalid", field: "ct" };
    const eid = input.id;
    if (typeof eid !== "string" || !ENV_ID_RE.test(eid)) return { ok: false, status: 400, error: "invalid", field: "id" };
    const now = Date.now();
    const key = "sig:" + ip;
    sql.exec("DELETE FROM rate WHERE ts < ?", now - RATE_WINDOW_MS);
    const n = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM rate WHERE ip = ? AND ts >= ?", key, now - RATE_WINDOW_MS).one().n;
    if (n >= SIGNAL_LIMIT) return { ok: false, status: 429, error: "rate_limited", retryAfter: 5 };
    sql.exec("INSERT INTO rate (ip, ts) VALUES (?, ?)", key, now);
    const envelope: ZkEnvelope = { id: eid, room: id, from, epoch, iv, ct, ts: now };
    this.broadcast({ type: "signal", envelope });
    return { ok: true, envelope };
  }

  /** RPC: sliding 1-minute rate limit on an arbitrary key (true = allowed, and counted). */
  allow(key: string, limit: number): boolean {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("DELETE FROM rate WHERE ts < ?", now - RATE_WINDOW_MS);
    const n = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM rate WHERE ip = ? AND ts >= ?", key, now - RATE_WINDOW_MS).one().n;
    if (n >= limit) return false;
    sql.exec("INSERT INTO rate (ip, ts) VALUES (?, ?)", key, now);
    return true;
  }

  /** RPC: up to 200 envelopes after `since`, oldest -> newest (the first 200 after it). */
  getMessages(id: string, since: number): ZkEnvelope[] {
    return this.ctx.storage.sql
      .exec<MsgRow>("SELECT * FROM msgs WHERE ts > ? ORDER BY ts ASC LIMIT ?", since, PAGE)
      .toArray()
      .map((r) => toEnvelope(id, r));
  }

  /** WebSocket upgrade (Hibernation API). Server -> client only; clients send POSTs. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected WebSocket upgrade", { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (message === "ping") ws.send("pong");
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // already closed
    }
  }

  webSocketError(): void {}

  private broadcast(msg: unknown): void {
    const payload = JSON.stringify(msg);
    for (const s of this.ctx.getWebSockets()) {
      try {
        s.send(payload);
      } catch {
        // socket going away
      }
    }
  }
}

// ---------- HTTP handlers ----------

interface KeyRow { fp: string; handle: string; avatar: string; pub_json: string; created_at: number }
const toKey = (r: KeyRow): ZkKey => ({ fp: r.fp, handle: r.handle, avatar: r.avatar, pub: JSON.parse(r.pub_json) as ZkKey["pub"], createdAt: r.created_at });

async function postKey(req: Request, env: Env): Promise<Response> {
  const got = await readRaw(req, 16_384);
  if (!got) return err(req, "invalid_body", 400);
  const { raw, body } = got;
  const fp = body.fp, pub = body.pub;
  if (typeof fp !== "string" || !FP_RE.test(fp)) return err(req, "invalid", 400, { field: "fp" });
  if (!isObj(pub) || pub.kty !== "EC" || pub.crv !== "P-256" || !isB64u(pub.x, COORD_LEN) || !isB64u(pub.y, COORD_LEN)) return err(req, "invalid", 400, { field: "pub" });
  if ((await fingerprint(pub.x, pub.y)) !== fp) return err(req, "fp_mismatch", 400, { field: "fp" });
  // signed in: the key is bound to the account, and the handle / avatar come from it (nobody can claim someone else's handle)
  const account = await getAccount(req, env);
  // name / avatar: once the identity has a signing key, only a request signed by it (or by its own account) may change
  // them, so nobody can relabel someone else's chat identity from its public key alone
  const owner = await env.DB.prepare("SELECT sig_pub, account_id, handle, avatar FROM zk_keys WHERE fp = ?").bind(fp).first<{ sig_pub: string | null; account_id: string | null; handle: string; avatar: string }>();
  const mayRename = !owner?.sig_pub || (!!account && owner.account_id === account.id) || (await checkSig(req, env, fp, "/api/zk/keys", raw)) === null;
  const handle = !mayRename ? owner!.handle : account?.handle ?? (clean(str(body.handle) ?? "").slice(0, 32) || "anon");
  const avatar = !mayRename ? owner!.avatar : account?.avatar ?? (str(body.avatar) ?? "").slice(0, 512);
  const canon = { kty: "EC", crv: "P-256", x: pub.x, y: pub.y };
  const now = Date.now();
  // signing key: set once per fp. Only the account the key belongs to (or a not-yet-bound key) may set it,
  // and it can't be swapped afterwards — so nobody can take over someone else's identity by registering their own.
  let sigPub: string | null = null;
  if (body.sigPub !== undefined) {
    if (!isSigPub(body.sigPub)) return err(req, "invalid", 400, { field: "sigPub" });
    sigPub = JSON.stringify({ kty: "EC", crv: "P-256", x: body.sigPub.x, y: body.sigPub.y });
    const cur = await env.DB.prepare("SELECT sig_pub, account_id FROM zk_keys WHERE fp = ?").bind(fp).first<{ sig_pub: string | null; account_id: string | null }>();
    if (cur?.sig_pub && cur.sig_pub !== sigPub) return err(req, "sig_key_locked", 409);
    if (cur && cur.account_id && cur.account_id !== account?.id) return err(req, "forbidden", 403);
    // first signing key: the device must prove it holds the identity's ECDH key (verify/OpinionVerify/ZkChat/Identity.lean).
    // Without the proof the identity key is still published, just without a signing key (older app versions).
    if (!cur?.sig_pub && !(await provesKey(env, fp, canon, body.sigPub, body.pop))) sigPub = null;
  }
  await env.DB.prepare(
    "INSERT INTO zk_keys (fp, handle, avatar, pub_json, created_at, account_id, seen_at, sig_pub) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, ?7) ON CONFLICT(fp) DO UPDATE SET handle = excluded.handle, avatar = excluded.avatar, account_id = COALESCE(excluded.account_id, zk_keys.account_id), seen_at = excluded.seen_at, sig_pub = COALESCE(zk_keys.sig_pub, excluded.sig_pub)",
  ).bind(fp, handle, avatar, JSON.stringify(canon), now, account?.id ?? null, sigPub).run();
  const row = await env.DB.prepare("SELECT * FROM zk_keys WHERE fp = ?").bind(fp).first<KeyRow>();
  return json(req, row ? toKey(row) : null, 201);
}

/** One-time ECDH challenge: the device answers with HMAC(ECDH(identity, challenge), fp|sigPub|id). */
async function challenge(req: Request, env: Env): Promise<Response> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
  const priv = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM zk_challenges WHERE at < ?").bind(now - SIG_WINDOW_MS),
    env.DB.prepare("INSERT INTO zk_challenges (id, priv, at) VALUES (?, ?, ?)").bind(id, JSON.stringify(priv), now),
  ]);
  return json(req, { id, pub: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y } });
}

async function provesKey(env: Env, fp: string, idPub: { x: unknown; y: unknown }, sigPub: { x: string; y: string }, pop: unknown): Promise<boolean> {
  if (!isObj(pop) || typeof pop.id !== "string" || !isB64u(pop.mac)) return false;
  const row = await env.DB.prepare("DELETE FROM zk_challenges WHERE id = ? AND at >= ? RETURNING priv").bind(pop.id, Date.now() - SIG_WINDOW_MS).first<{ priv: string }>();
  if (!row) return false;
  try {
    const priv = await crypto.subtle.importKey("jwk", JSON.parse(row.priv) as JsonWebKey, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: idPub.x as string, y: idPub.y as string }, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: pub } as unknown as SubtleCryptoDeriveKeyAlgorithm, priv, 256);
    const hk = await crypto.subtle.importKey("raw", bits, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", hk, unb64u(pop.mac), new TextEncoder().encode(`opinion-zk-pop|${fp}|${sigPub.x}|${sigPub.y}|${pop.id}`));
  } catch {
    return false;
  }
}

async function getKeys(req: Request, env: Env, url: URL, fp: string | null): Promise<Response> {
  if (fp !== null) {
    if (!FP_RE.test(fp)) return err(req, "invalid", 400, { field: "fp" });
    const row = await env.DB.prepare("SELECT * FROM zk_keys WHERE fp = ?").bind(fp).first<KeyRow>();
    return row ? json(req, toKey(row)) : err(req, "not_found", 404);
  }
  const handle = clean(url.searchParams.get("handle") ?? "").slice(0, 32);
  if (!handle) return err(req, "invalid", 400, { field: "handle" });
  // only keys bound to the account that owns this handle; the device they used most recently
  const row = await env.DB.prepare(
    "SELECT k.fp, a.handle, a.avatar, k.pub_json, k.created_at FROM zk_keys k JOIN accounts a ON a.id = k.account_id WHERE lower(a.handle) = lower(?) ORDER BY k.seen_at DESC LIMIT 1",
  ).bind(handle.startsWith("@") ? handle : "@" + handle).first<KeyRow>();
  return row ? json(req, toKey(row)) : err(req, "not_found", 404);
}

async function putRoom(req: Request, env: Env, id: string, path: string): Promise<Response> {
  const got = await readRaw(req, MAX_ROOM_BODY);
  if (!got) return err(req, "invalid_body", 400);
  const body = got.body;
  if (typeof body.by === "string" && FP_RE.test(body.by)) {
    const bad = await checkSig(req, env, body.by, path, got.raw);
    if (bad) return err(req, bad, 401);
  }
  const res = await env.ZK_ROOM.getByName(id).putRoom(id, body.room, body.by);
  if (!res.ok) return err(req, res.error, res.status, res.field ? { field: res.field } : {});
  // Membership index for GET /api/zk/rooms?member=fp (rewritten on every accepted PUT).
  await env.DB.batch([
    env.DB.prepare("DELETE FROM zk_room_members WHERE room = ?").bind(id),
    ...res.room.members.map((fp) => env.DB.prepare("INSERT OR IGNORE INTO zk_room_members (room, fp) VALUES (?, ?)").bind(id, fp)),
  ]);
  return json(req, res.room);
}

async function listRooms(req: Request, env: Env, url: URL): Promise<Response> {
  const member = url.searchParams.get("member") ?? "";
  if (!FP_RE.test(member)) return err(req, "invalid", 400, { field: "member" });
  const { results } = await env.DB.prepare("SELECT room FROM zk_room_members WHERE fp = ? LIMIT 100").bind(member).all<{ room: string }>();
  const rooms = await Promise.all(results.map((r) => env.ZK_ROOM.getByName(r.room).getRoom()));
  return json(req, { rooms: rooms.filter((r): r is ZkRoomRecord => !!r && r.members.includes(member)) });
}

/**
 * ICE servers for calls. STUN always; TURN (Cloudflare Realtime) when TURN_KEY_ID / TURN_KEY_API_TOKEN are set —
 * short-lived credentials, signed-in accounts only (TURN relays traffic we pay for). Media stays DTLS-SRTP
 * encrypted end to end; TURN only forwards packets it cannot read.
 */
async function turn(req: Request, env: Env): Promise<Response> {
  const stun = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
  const account = await getAccount(req, env);
  if (!account) return err(req, "sign_in_required", 401);
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return json(req, { iceServers: stun, turn: false });
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: 4 * 3600 }),
    });
    if (!r.ok) throw new Error(`turn_${r.status}`);
    const j = (await r.json()) as { iceServers?: { urls: string | string[]; username?: string; credential?: string }[] | { urls: string | string[]; username?: string; credential?: string } };
    const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
    // port 53 is blocked by most browsers / networks and only slows ICE down
    const servers = list
      .map((s) => ({ ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)) }))
      .filter((s) => s.urls.length);
    return json(req, { iceServers: servers.length ? servers : stun, turn: servers.some((s) => s.urls.some((u) => u.startsWith("turn"))) });
  } catch (e) {
    console.error(JSON.stringify({ msg: "turn_creds_failed", error: String(e) }));
    return json(req, { iceServers: stun, turn: false });
  }
}

/**
 * Push to room members who may have the app closed. Metadata only (sender handle, room name for groups):
 * message text is end-to-end encrypted and the relay can't read it. The phone's service worker skips the
 * notification when the app is open on screen (the app rings / toasts itself).
 */
async function notifyRoom(env: Env, roomId: string, from: string, kind: "msg" | "missed" | "call" | "end", o: { to?: string[]; video?: boolean; call?: string }): Promise<void> {
  try {
    const room = await env.ZK_ROOM.getByName(roomId).getRoom();
    if (!room) return;
    const to = (o.to ?? room.members).filter((fp) => fp !== from && room.members.includes(fp));
    if (!to.length) return;
    const who = (await env.DB.prepare("SELECT handle FROM zk_keys WHERE fp = ?").bind(from).first<{ handle: string }>())?.handle ?? "Someone";
    const where = room.kind === "group" ? (room.name || "a private room").slice(0, 60) : "";
    const url = `/?chat=${encodeURIComponent(roomId)}`;
    const what = o.video ? "video" : "voice";
    let p: PushPayload;
    if (kind === "call") p = { t: "call", title: where ? `${where} · group ${what} call` : `${who}`, body: where ? `${who} is calling · tap to join` : `Incoming ${what} call · tap to answer`, tag: `call-${roomId}`, url: url + "&call=1", video: !!o.video };
    else if (kind === "end") p = { t: "end", title: "", body: "", tag: `call-${roomId}`, url };
    else if (kind === "missed") p = { t: "missed", title: where ? `${where}` : `${who}`, body: where ? `Missed call from ${who}` : "Missed call", tag: `call-${roomId}`, url };
    else p = { t: "msg", title: where ? `${where}` : `${who}`, body: where ? `${who}: new encrypted message` : "New encrypted message", tag: `msg-${roomId}`, url };
    await pushTo(env, to, p, kind === "call" ? { ttl: 45, urgency: "high" } : kind === "msg" ? { ttl: 86400, urgency: "normal" } : { ttl: 86400, urgency: "high" });
  } catch (e) {
    console.error(JSON.stringify({ msg: "notify_room_failed", error: String(e) }));
  }
}

/** Returns null when the path is not a /api/zk/* route this module owns. */
export async function handleZk(req: Request, env: Env, url: URL, path: string, m: string, ctx?: ExecutionContext): Promise<Response | null> {
  if (path === "/api/zk/keys") {
    if (m === "POST") return postKey(req, env);
    if (m === "GET") return getKeys(req, env, url, null);
    return err(req, "method_not_allowed", 405);
  }
  const key = path.match(/^\/api\/zk\/keys\/([^/]+)$/);
  if (key) return m === "GET" ? getKeys(req, env, url, key[1] as string) : err(req, "method_not_allowed", 405);

  if (path === "/api/zk/rooms") return m === "GET" ? listRooms(req, env, url) : err(req, "method_not_allowed", 405);

  if (path === "/api/zk/challenge") return m === "POST" ? challenge(req, env) : err(req, "method_not_allowed", 405);
  if (path === "/api/zk/turn") return m === "GET" ? turn(req, env) : err(req, "method_not_allowed", 405);

  const r = path.match(/^\/api\/zk\/rooms\/([^/]+)(?:\/(messages|ws|signal|notify))?$/);
  if (!r) return null;
  const id = r[1] as string;
  if (!ROOM_ID_RE.test(id)) return err(req, "invalid_room_id", 400);
  const stub = env.ZK_ROOM.getByName(id);

  if (!r[2]) {
    if (m === "PUT") return putRoom(req, env, id, path);
    if (m === "GET") {
      const room = await stub.getRoom();
      return room ? json(req, room) : err(req, "not_found", 404);
    }
    return err(req, "method_not_allowed", 405);
  }

  if (r[2] === "messages") {
    if (m === "POST") {
      const got = await readRaw(req, MAX_MSG_BODY);
      if (!got) return err(req, "invalid_body", 400);
      const body = got.body;
      const from = isObj(body.envelope) ? body.envelope.from : null;
      if (typeof from === "string" && FP_RE.test(from)) {
        const bad = await checkSig(req, env, from, path, got.raw);
        if (bad) return err(req, bad, 401);
      }
      const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
      const res = await stub.postMessage(id, body.envelope, ip);
      if (!res.ok) {
        return err(req, res.error, res.status, { ...(res.field ? { field: res.field } : {}), ...(res.retryAfter ? { retryAfter: res.retryAfter } : {}) }, res.retryAfter ? { "Retry-After": String(res.retryAfter) } : {});
      }
      // tell members who aren't in the app (metadata only: who + where, never the text)
      const kind = body.push === false ? null : body.push === "missed" ? "missed" : "msg";
      if (kind) {
        const job = notifyRoom(env, id, res.envelope.from, kind, {});
        if (ctx) ctx.waitUntil(job);
        else await job;
      }
      return json(req, res.envelope, 201);
    }
    if (m === "GET") {
      if (!(await stub.getRoom())) return err(req, "not_found", 404);
      const since = Number(url.searchParams.get("since") ?? 0);
      return json(req, { messages: await stub.getMessages(id, Number.isFinite(since) ? since : 0) });
    }
    return err(req, "method_not_allowed", 405);
  }

  if (r[2] === "notify") {
    // the caller asks the relay to ring members' phones (push) — signed, members only, rate limited
    if (m !== "POST") return err(req, "method_not_allowed", 405);
    const got = await readRaw(req, MAX_ROOM_BODY);
    if (!got) return err(req, "invalid_body", 400);
    const b = got.body;
    const from = b.from;
    if (typeof from !== "string" || !FP_RE.test(from)) return err(req, "invalid", 400, { field: "from" });
    const bad = await checkSig(req, env, from, path, got.raw);
    if (bad) return err(req, bad, 401);
    const room = await stub.getRoom();
    if (!room) return err(req, "not_found", 404);
    if (!room.members.includes(from)) return err(req, "not_a_member", 403);
    if (!(await stub.allow("notify:" + from, 30))) return err(req, "rate_limited", 429);
    const to = Array.isArray(b.to) ? b.to.filter((x): x is string => typeof x === "string" && room.members.includes(x) && x !== from).slice(0, MAX_MEMBERS) : [];
    const kind = b.kind === "end" ? "end" : "call";
    const call = typeof b.call === "string" ? b.call.replace(/[^A-Za-z0-9]/g, "").slice(0, 32) : "";
    const job = notifyRoom(env, id, from, kind, { to, video: b.video === true, call });
    if (ctx) ctx.waitUntil(job);
    else await job;
    return json(req, { ok: true }, 202);
  }

  if (r[2] === "signal") {
    if (m !== "POST") return err(req, "method_not_allowed", 405);
    const got = await readRaw(req, MAX_MSG_BODY);
    if (!got) return err(req, "invalid_body", 400);
    const from = isObj(got.body.envelope) ? got.body.envelope.from : null;
    if (typeof from !== "string" || !FP_RE.test(from)) return err(req, "invalid", 400, { field: "from" });
    const bad = await checkSig(req, env, from, path, got.raw);
    if (bad) return err(req, bad, 401);
    const res = await stub.signal(id, got.body.envelope, req.headers.get("CF-Connecting-IP") ?? "unknown");
    if (!res.ok) return err(req, res.error, res.status, res.field ? { field: res.field } : {});
    return json(req, { ok: true }, 202);
  }

  if (m !== "GET") return err(req, "method_not_allowed", 405);
  if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return err(req, "expected_websocket", 426);
  if (!(await stub.getRoom())) return err(req, "not_found", 404);
  return stub.fetch(req);
}
