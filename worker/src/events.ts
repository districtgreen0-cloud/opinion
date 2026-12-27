/**
 * Events people create in OPINION (Luma-style create + RSVP + calendar).
 *
 *   GET  /api/events/near?lat&lng&r=40     public events around a point (r km), not ended, not cancelled
 *   GET  /api/events/mine                  signed in: events I host + events I'm going to / pending (calendar)
 *   POST /api/events/cover                 signed in, multipart `file` (webp/jpeg ≤ 1.2 MB) → { key, url }
 *   POST /api/events/create                signed in, JSON (see parse()) → { event }
 *   GET  /api/events/:id                   one event (private ones too: anyone with the link)
 *   POST /api/events/:id/rsvp              signed in, { going: boolean } → { status }
 *   GET  /api/events/:id/guests            host only: guest list
 *   POST /api/events/:id/guests/:acc       host only, { status: 'going' | 'declined' } (approve / decline)
 *   POST /api/events/:id/cancel            host only
 *   GET  /api/events/:id/checkins          host only: going guests with ticket + check-in state, totals
 *   POST /api/events/:id/checkin           host only, { code } (scanned QR / link) | { short } (8-char number) | { accountId }
 *                                          → { result: 'checked_in' | 'already' | 'not_valid' | 'wrong_event' | 'not_found', holder?, at? }
 *   POST /api/events/:id/invite            host only, { emails: string[], kind: 'invite' | 'ticket', name? }
 *                                          invite = email with a Register button · ticket = approved + ticket emailed now
 *   GET  /api/events/:id/ics               iCalendar file ("Add to calendar")
 *   GET  /api/events/:id/members           host + going guests (public events: anyone; private: members)
 *   GET  /api/events/:id/messages?after=   event crew chat (public: any signed-in account; private: host + guests)
 *   POST /api/events/:id/messages          { text } → { message }
 *   GET  /api/events/inbox?since=ms        signed in: join requests / new guests on my events, chat messages in my
 *                                          events (hosting, registered, or chatted in), and my own approvals
 *
 * Paid tickets: the price is stored and shown; RSVPs to paid events are reservations until USDC checkout ships.
 */
import { blobBackend, blobConfigured, blobPut } from "./blob";
import { getAccount } from "./auth";
import { err, json, readJson } from "./http";
import { sendMail } from "./mail";
import { grantTicket, issueTicket, mailInvite, randomCode } from "./tickets";
import { parsePalette } from "./ticketArt";

type Row = {
  id: string; account_id: string; host_handle: string; host_avatar: string; title: string; description: string; theme: string;
  cover_key: string | null; art_key?: string | null; body_key?: string | null; palette?: string | null; starts_at: number; ends_at: number; tz: string; venue: string; address: string; lat: number | null; lng: number | null;
  virtual_url: string; visibility: "public" | "private"; price_usdc: number; require_approval: number; capacity: number | null; cancelled: number; created_at: number;
  going?: number; my_status?: string | null;
};
type GuestStatus = "going" | "pending" | "waitlist" | "declined";

const THEMES = ["minimal", "stripes", "grid", "aurora", "mono", "sunset", "ink", "dots"];
const MAX_COVER = 1_200_000;
const HOUR = 3600_000;

const out = (r: Row) => ({
  id: r.id,
  source: "opinion" as const,
  hostId: r.account_id,
  host: r.host_handle.replace(/^@/, ""),
  hostAvatar: r.host_avatar,
  title: r.title,
  description: r.description,
  theme: r.theme,
  coverUrl: r.cover_key ? `/api/media/${r.cover_key}` : null,
  bodyUrl: r.body_key ? `/api/media/${r.body_key}` : null,
  artUrl: `/api/tickets/art/${r.id}.png`,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  tz: r.tz,
  venue: r.venue,
  address: r.address,
  lat: r.lat,
  lng: r.lng,
  virtualUrl: r.virtual_url,
  visibility: r.visibility,
  priceUsdc: r.price_usdc,
  requireApproval: !!r.require_approval,
  capacity: r.capacity,
  cancelled: !!r.cancelled,
  going: r.going ?? 0,
  myStatus: (r.my_status ?? null) as GuestStatus | null,
});

const SELECT = (me: string) => `SELECT e.*,
  (SELECT COUNT(*) FROM event_guests g WHERE g.event_id = e.id AND g.status = 'going') AS going,
  (SELECT status FROM event_guests g WHERE g.event_id = e.id AND g.account_id = '${me.replace(/[^0-9A-Za-z_-]/g, "")}') AS my_status
  FROM user_events e`;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const httpUrl = (v: string) => {
  if (!v) return "";
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
};

function parse(b: Record<string, unknown> | null): { ok: true; v: Omit<Row, "id" | "account_id" | "host_handle" | "host_avatar" | "cancelled" | "created_at"> } | { ok: false; field: string } {
  if (!b) return { ok: false, field: "body" };
  const title = str(b.title, 120);
  if (title.length < 2) return { ok: false, field: "title" };
  const startsAt = Number(b.startsAt);
  const endsAt = Number(b.endsAt);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) return { ok: false, field: "time" };
  if (endsAt < Date.now() - HOUR) return { ok: false, field: "time" };
  if (endsAt - startsAt > 31 * 24 * HOUR) return { ok: false, field: "time" };
  const lat = b.lat === null || b.lat === undefined ? null : Number(b.lat);
  const lng = b.lng === null || b.lng === undefined ? null : Number(b.lng);
  const hasGeo = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const virtualUrl = httpUrl(str(b.virtualUrl, 500));
  if (!hasGeo && !virtualUrl) return { ok: false, field: "location" };
  const price = Number(b.priceUsdc ?? 0);
  if (!Number.isFinite(price) || price < 0 || price > 100_000) return { ok: false, field: "priceUsdc" };
  const cap = b.capacity === null || b.capacity === undefined || b.capacity === "" ? null : Math.floor(Number(b.capacity));
  if (cap !== null && (!Number.isFinite(cap) || cap < 1 || cap > 1_000_000)) return { ok: false, field: "capacity" };
  // cover style id (web lib/coverArt) or one of the older CSS themes
  const theme = THEMES.includes(String(b.theme)) || /^[a-z]{3,12}$/.test(String(b.theme)) ? String(b.theme) : "minimal";
  const okKey = (k: unknown) => (typeof k === "string" && /^events\/covers\/[0-9a-f-]{36}\.(webp|jpg)$/.test(k) ? k : null);
  const coverKey = okKey(b.coverKey);
  const artKey = okKey(b.artKey);
  const bodyKey = okKey(b.bodyKey);
  const pal = parsePalette(b.palette);
  return {
    ok: true,
    v: {
      title,
      description: str(b.description, 4000),
      theme,
      cover_key: coverKey,
      art_key: artKey,
      body_key: bodyKey,
      palette: pal ? JSON.stringify(pal) : null,
      starts_at: Math.round(startsAt),
      ends_at: Math.round(endsAt),
      tz: str(b.tz, 64) || "UTC",
      venue: str(b.venue, 140),
      address: str(b.address, 240),
      lat: hasGeo ? lat : null,
      lng: hasGeo ? lng : null,
      virtual_url: virtualUrl,
      visibility: b.visibility === "private" ? "private" : "public",
      price_usdc: Math.round(price * 100) / 100,
      require_approval: b.requireApproval ? 1 : 0,
      capacity: cap,
    },
  };
}

function sniff(b: Uint8Array): "image/webp" | "image/jpeg" | null {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

async function one(env: Env, id: string, me: string): Promise<Row | null> {
  return env.DB.prepare(`${SELECT(me)} WHERE e.id = ?`).bind(id).first<Row>();
}

// ---------- iCalendar ----------
const icsDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** RFC 5545 lines must be ≤ 75 octets: fold longer ones. */
const fold = (line: string) => {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    parts.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  parts.push(rest);
  return parts.join("\r\n");
};
function ics(r: Row, origin: string): string {
  const where = r.virtual_url || [r.venue, r.address].filter(Boolean).join(", ");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OPINION//Events//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${r.id}@useopinion.io`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(r.starts_at)}`,
    `DTEND:${icsDate(r.ends_at)}`,
    `SUMMARY:${icsText(r.title)}`,
    `DESCRIPTION:${icsText([r.description, `Hosted by @${r.host_handle.replace(/^@/, "")} on OPINION`, `${origin}/?event=${r.id}`].filter(Boolean).join("\n\n"))}`,
    ...(where ? [`LOCATION:${icsText(where)}`] : []),
    ...(r.lat !== null && r.lng !== null ? [`GEO:${r.lat};${r.lng}`] : []),
    `URL:${origin}/?event=${r.id}`,
    ...(r.cancelled ? ["STATUS:CANCELLED"] : []),
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

type Msg = { id: string; event_id: string; account_id: string; handle: string; avatar: string; text: string; created_at: number; title?: string };
const msgOut = (r: Msg) => ({ id: r.id, eventId: r.event_id, accountId: r.account_id, handle: r.handle.replace(/^@/, ""), avatar: r.avatar, text: r.text, createdAt: r.created_at, ...(r.title ? { eventTitle: r.title } : {}) });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Email the host when someone asks to join (needs their approval). Best effort, never blocks the RSVP. */
/** Event time / place / link changed → tell everyone who is going (accounts with an email + email-only ticket holders). */
async function mailUpdate(env: Env, id: string, before: Row, v: Omit<Row, "id" | "account_id" | "host_handle" | "host_avatar" | "cancelled" | "created_at">) {
  try {
    const { results } = await env.DB.prepare(
      "SELECT g.account_id, a.email FROM event_guests g LEFT JOIN accounts a ON a.id = g.account_id WHERE g.event_id = ? AND g.status = 'going' AND g.account_id != ? LIMIT 300",
    ).bind(id, before.account_id).all<{ account_id: string; email: string | null }>();
    const emails = [...new Set(results.map((r) => r.email ?? (r.account_id.startsWith("email:") ? r.account_id.slice(6) : null)).filter((e): e is string => !!e && e.includes("@")))];
    if (!emails.length) return;
    const app = env.APP_URL || "https://app.useopinion.io";
    const link = `${app}/?event=${id}`;
    const tz = v.tz || "UTC";
    const fmt = (a: number, b: number) => {
      try {
        return `${new Date(a).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} – ${new Date(b).toLocaleString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" })} (${tz})`;
      } catch {
        return new Date(a).toUTCString();
      }
    };
    const place = (x: { lat: number | null; venue: string; address: string; virtual_url: string }) => (x.lat !== null ? [x.venue, x.address].filter(Boolean).join(", ") + (x.virtual_url ? " · also online" : "") : x.virtual_url ? "Online" : x.venue);
    const changes: [string, string, string][] = [];
    if (before.starts_at !== v.starts_at || before.ends_at !== v.ends_at) changes.push(["WHEN", fmt(before.starts_at, before.ends_at), fmt(v.starts_at, v.ends_at)]);
    const pb = place(before), pa = place(v);
    if (pb !== pa || before.lat !== v.lat || before.lng !== v.lng) changes.push(["WHERE", pb, pa]);
    if (before.virtual_url !== v.virtual_url && v.virtual_url) changes.push(["ONLINE LINK", before.virtual_url ? "previous link" : "none", "new link on your ticket page"]);
    const e = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const text = `"${v.title}" was updated by the host.\n\n${changes.map(([k, a, b]) => `${k}: ${b} (was: ${a})`).join("\n")}\n\nYour ticket still works. Details: ${link}\n\n— OPINION`;
    const html = `<!doctype html><html><body style="margin:0;background:#0b0c0f;padding:24px 12px;font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;color:#e8e9ed">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:460px;background:#15171c;border:1px solid #2a2d35;border-radius:22px" cellpadding="0" cellspacing="0">
<tr><td style="padding:22px 24px 4px;font:700 12px/1 -apple-system,Inter,Arial;letter-spacing:.25em;color:#ffb020">EVENT UPDATED</td></tr>
<tr><td style="padding:10px 24px 0;font:700 24px/1.2 -apple-system,Inter,Arial;color:#fff">${e(v.title)}</td></tr>
<tr><td style="padding:16px 24px 0"><table role="presentation" width="100%" style="border-top:1px solid #2a2d35" cellpadding="0" cellspacing="0">
${changes.map(([k, a, b]) => `<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">${k}</td></tr><tr><td style="font-size:15px;color:#fff">${e(b)}</td></tr><tr><td style="font-size:12.5px;color:#6b6f79;text-decoration:line-through">${e(a)}</td></tr>`).join("")}
</table></td></tr>
<tr><td style="padding:16px 24px 0;font-size:13.5px;color:#c9ccd3">Your ticket still works — no need to do anything.</td></tr>
<tr><td style="padding:18px 24px 22px"><a href="${e(link)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#fff;color:#000;font:600 15px/1 -apple-system,Inter,Arial;text-decoration:none">View event</a></td></tr>
</table></td></tr></table></body></html>`;
    for (const to of emails)
      await sendMail(env, { to, from: env.MAIL_FROM_HELLO ?? env.EMAIL_FROM, ...(env.MAIL_REPLY_TO ? { replyTo: env.MAIL_REPLY_TO } : {}), subject: `Updated: ${v.title}`, text, html });
  } catch (e) {
    console.error(JSON.stringify({ msg: "event_update_mail_failed", error: String(e) }));
  }
}

async function mailHost(env: Env, row: Row, guest: string, status: string) {
  try {
    const host = await env.DB.prepare("SELECT email FROM accounts WHERE id = ?").bind(row.account_id).first<{ email: string | null }>();
    if (!host?.email) return;
    const app = env.APP_URL || "https://app.useopinion.io";
    const link = `${app}/?event=${row.id}`;
    const what = status === "waitlist" ? "joined the waitlist for" : "asked to join";
    const text = `@${guest.replace(/^@/, "")} ${what} your event "${row.title}".\n\nApprove or decline: ${link}\n\n— OPINION`;
    await sendMail(env, {
      to: host.email, from: env.MAIL_FROM_HELLO ?? env.EMAIL_FROM, ...(env.MAIL_REPLY_TO ? { replyTo: env.MAIL_REPLY_TO } : {}),
      subject: `@${guest.replace(/^@/, "")} ${what} ${row.title}`, text,
      html: `<p>${esc(text).replace(/\n/g, "<br>").replace(esc(link), `<a href="${link}">${esc(link)}</a>`)}</p>`,
    });
  } catch (e) {
    console.error(JSON.stringify({ msg: "event_host_mail_failed", error: String(e) }));
  }
}

/** Can this account read / write the event's crew chat? */
const inChat = (row: Row, accId: string) => row.visibility === "public" || row.account_id === accId || (!!row.my_status && row.my_status !== "declined");

export async function handleUserEvents(req: Request, env: Env, ctx: ExecutionContext, url: URL, path: string, m: string): Promise<Response | null> {
  if (!path.startsWith("/api/events/")) return null;
  const rest = path.slice("/api/events/".length).split("/");

  if (rest[0] === "near" && m === "GET") {
    const lat = Number(url.searchParams.get("lat"));
    const lng = Number(url.searchParams.get("lng"));
    const r = Math.min(200, Math.max(1, Number(url.searchParams.get("r") ?? 40)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return err(req, "invalid_location", 400);
    const dLat = r / 111;
    const dLng = r / (111 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
    const me = (await getAccount(req, env))?.id ?? "";
    const { results } = await env.DB.prepare(
      `${SELECT(me)} WHERE e.visibility = 'public' AND e.cancelled = 0 AND e.ends_at > ? AND e.lat BETWEEN ? AND ? AND e.lng BETWEEN ? AND ? ORDER BY e.starts_at ASC LIMIT 200`,
    ).bind(Date.now(), lat - dLat, lat + dLat, lng - dLng, lng + dLng).all<Row>();
    return json(req, { events: results.map(out) });
  }

  if (rest[0] === "mine" && m === "GET") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const since = Date.now() - 62 * 24 * HOUR;
    const { results } = await env.DB.prepare(
      `${SELECT(acc.id)} WHERE e.ends_at > ? AND (e.account_id = ? OR e.id IN (SELECT event_id FROM event_guests WHERE account_id = ? AND status IN ('going','pending','waitlist'))) ORDER BY e.starts_at ASC LIMIT 300`,
    ).bind(since, acc.id, acc.id).all<Row>();
    return json(req, { events: results.map(out) });
  }

  if (rest[0] === "inbox" && m === "GET") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const now = Date.now();
    const since = Math.max(now - 14 * 24 * HOUR, Number(url.searchParams.get("since")) || 0);
    const [reqs, msgs, mine] = await Promise.all([
      env.DB.prepare(
        `SELECT g.event_id AS eventId, e.title AS eventTitle, g.account_id AS accountId, ltrim(g.handle, '@') AS handle, g.avatar, g.status, g.created_at AS createdAt
         FROM event_guests g JOIN user_events e ON e.id = g.event_id
         WHERE e.account_id = ? AND g.account_id != ? AND e.cancelled = 0 AND e.ends_at > ? AND (g.status IN ('pending', 'waitlist') OR g.created_at > ?)
         ORDER BY g.created_at DESC LIMIT 60`,
      ).bind(acc.id, acc.id, now, since).all(),
      env.DB.prepare(
        `SELECT m.*, e.title FROM event_messages m JOIN user_events e ON e.id = m.event_id
         WHERE m.created_at > ? AND m.account_id != ? AND e.cancelled = 0
           AND (e.account_id = ?
             OR m.event_id IN (SELECT event_id FROM event_guests WHERE account_id = ? AND status IN ('going', 'pending', 'waitlist'))
             OR m.event_id IN (SELECT DISTINCT event_id FROM event_messages WHERE account_id = ?))
         ORDER BY m.created_at DESC LIMIT 60`,
      ).bind(since, acc.id, acc.id, acc.id, acc.id).all<Msg>(),
      env.DB.prepare(
        `SELECT g.event_id AS eventId, e.title AS eventTitle, g.status, g.updated_at AS updatedAt
         FROM event_guests g JOIN user_events e ON e.id = g.event_id WHERE g.account_id = ? AND g.updated_at > ? ORDER BY g.updated_at DESC LIMIT 30`,
      ).bind(acc.id, since).all(),
    ]);
    return json(req, { now, requests: reqs.results, messages: msgs.results.map(msgOut), updates: mine.results });
  }

  if (rest[0] === "cover" && m === "POST") {
    if (!blobConfigured(env)) return err(req, "media_not_configured", 501);
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    if (Number(req.headers.get("Content-Length") ?? 0) > MAX_COVER + 16 * 1024) return err(req, "too_large", 413);
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !file.size || file.size > MAX_COVER) return err(req, "invalid_image", 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniff(bytes);
    if (!type) return err(req, "invalid_image", 400);
    const key = `events/covers/${crypto.randomUUID()}.${type === "image/webp" ? "webp" : "jpg"}`;
    try {
      await blobPut(env, key, bytes, type);
    } catch (e) {
      console.error(JSON.stringify({ msg: "cover_upload_failed", backend: blobBackend(env), error: String(e) }));
      return err(req, "storage_unavailable", 503);
    }
    return json(req, { key, url: `/api/media/${key}` }, 201);
  }

  if (rest[0] === "create" && m === "POST") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const p = parse(await readJson(req));
    if (!p.ok) return err(req, "invalid", 400, { field: p.field });
    const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM user_events WHERE account_id = ? AND created_at > ?").bind(acc.id, Date.now() - 24 * HOUR).first<{ n: number }>();
    if ((recent?.n ?? 0) >= 20) return err(req, "rate_limited", 429);
    const id = crypto.randomUUID();
    const v = p.v;
    await env.DB.prepare(
      `INSERT INTO user_events (id, account_id, host_handle, host_avatar, title, description, theme, cover_key, art_key, body_key, palette, starts_at, ends_at, tz, venue, address, lat, lng, virtual_url, visibility, price_usdc, require_approval, capacity, cancelled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).bind(id, acc.id, acc.handle ?? "anon", acc.avatar ?? "", v.title, v.description, v.theme, v.cover_key, v.art_key ?? null, v.body_key ?? null, v.palette ?? null, v.starts_at, v.ends_at, v.tz, v.venue, v.address, v.lat, v.lng, v.virtual_url, v.visibility, v.price_usdc, v.require_approval, v.capacity, Date.now()).run();
    const row = await one(env, id, acc.id);
    return json(req, { event: row ? out(row) : null }, 201);
  }

  const id = rest[0] ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;

  if (rest.length === 1 && m === "GET") {
    const me = (await getAccount(req, env))?.id ?? "";
    const row = await one(env, id, me);
    return row ? json(req, { event: out(row) }) : err(req, "not_found", 404);
  }

  if (rest[1] === "ics" && m === "GET") {
    const row = await one(env, id, "");
    if (!row) return err(req, "not_found", 404);
    const slug = row.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "event";
    return new Response(ics(row, url.origin), {
      headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${slug}.ics"`, "cache-control": "no-store" },
    });
  }

  if (rest[1] === "members" && m === "GET") {
    const me = (await getAccount(req, env))?.id ?? "";
    const row = await one(env, id, me);
    if (!row) return err(req, "not_found", 404);
    if (!inChat(row, me)) return err(req, "forbidden", 403);
    const { results } = await env.DB.prepare(
      "SELECT account_id AS accountId, ltrim(handle, '@') AS handle, avatar, status FROM event_guests WHERE event_id = ? AND status = 'going' ORDER BY created_at ASC LIMIT 200",
    ).bind(id).all();
    return json(req, { host: { accountId: row.account_id, handle: row.host_handle.replace(/^@/, ""), avatar: row.host_avatar }, guests: results });
  }

  const acc = await getAccount(req, env);
  if (!acc) return err(req, "sign_in_required", 401);
  const row = await one(env, id, acc.id);
  if (!row) return err(req, "not_found", 404);
  const isHost = row.account_id === acc.id;

  if (rest[1] === "messages" && m === "GET") {
    if (!inChat(row, acc.id)) return err(req, "forbidden", 403);
    const after = Number(url.searchParams.get("after")) || 0;
    const { results } = await env.DB.prepare(
      after
        ? "SELECT * FROM event_messages WHERE event_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT 200"
        : "SELECT * FROM (SELECT * FROM event_messages WHERE event_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 200) ORDER BY created_at ASC",
    ).bind(id, after).all<Msg>();
    return json(req, { messages: results.map(msgOut) });
  }
  if (rest[1] === "messages" && m === "POST") {
    if (!inChat(row, acc.id)) return err(req, "forbidden", 403);
    if (row.cancelled) return err(req, "cancelled", 409);
    const b = await readJson(req);
    const text = typeof b?.text === "string" ? b.text.trim().slice(0, 1000) : "";
    if (!text) return err(req, "invalid", 400);
    const now = Date.now();
    const burst = await env.DB.prepare("SELECT COUNT(*) AS n FROM event_messages WHERE account_id = ? AND created_at > ?").bind(acc.id, now - 60_000).first<{ n: number }>();
    if ((burst?.n ?? 0) >= 20) return err(req, "rate_limited", 429);
    const msg: Msg = { id: crypto.randomUUID(), event_id: id, account_id: acc.id, handle: acc.handle ?? "anon", avatar: acc.avatar ?? "", text, created_at: now };
    await env.DB.prepare("INSERT INTO event_messages (id, event_id, account_id, handle, avatar, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(msg.id, msg.event_id, msg.account_id, msg.handle, msg.avatar, msg.text, msg.created_at).run();
    return json(req, { message: msgOut(msg) }, 201);
  }

  if (rest[1] === "rsvp" && m === "POST") {
    const b = await readJson(req);
    if (row.cancelled) return err(req, "cancelled", 409);
    if (row.ends_at < Date.now()) return err(req, "ended", 409);
    if (!b?.going) {
      await env.DB.prepare("DELETE FROM event_guests WHERE event_id = ? AND account_id = ?").bind(id, acc.id).run();
      return json(req, { status: null });
    }
    if (row.my_status === "going" || row.my_status === "pending" || row.my_status === "waitlist") return json(req, { status: row.my_status });
    if (row.my_status === "declined") return err(req, "declined", 403);
    const full = row.capacity !== null && (row.going ?? 0) >= row.capacity;
    const status: GuestStatus = isHost ? "going" : full ? "waitlist" : row.require_approval ? "pending" : "going";
    await env.DB.prepare("INSERT OR REPLACE INTO event_guests (event_id, account_id, handle, avatar, status, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, acc.id, acc.handle ?? "anon", acc.avatar ?? "", status, Date.now()).run();
    if (!isHost && (status === "pending" || status === "waitlist")) ctx.waitUntil(mailHost(env, row, acc.handle ?? "someone", status));
    if (!isHost && status === "going") ctx.waitUntil(issueTicket(env, id, acc.id)); // straight in → ticket + email
    return json(req, { status });
  }

  if (!isHost) return err(req, "forbidden", 403);

  if (rest[1] === "guests" && rest.length === 2 && m === "GET") {
    const { results } = await env.DB.prepare("SELECT account_id AS accountId, ltrim(handle, '@') AS handle, avatar, status, created_at AS createdAt FROM event_guests WHERE event_id = ? ORDER BY created_at ASC").bind(id).all();
    return json(req, { guests: results });
  }
  if (rest[1] === "guests" && rest[2] && m === "POST") {
    const b = await readJson(req);
    const status = b?.status === "going" ? "going" : b?.status === "declined" ? "declined" : null;
    if (!status) return err(req, "invalid", 400);
    if (status === "going" && row.capacity !== null && (row.going ?? 0) >= row.capacity) return err(req, "full", 409);
    const r = await env.DB.prepare("UPDATE event_guests SET status = ?, updated_at = ? WHERE event_id = ? AND account_id = ?").bind(status, Date.now(), id, rest[2]).run();
    if (r.meta.changes && status === "going") ctx.waitUntil(issueTicket(env, id, rest[2])); // approved → ticket + email
    return r.meta.changes ? json(req, { ok: true, status }) : err(req, "not_found", 404);
  }
  if (rest[1] === "checkins" && m === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT g.account_id AS accountId, ltrim(g.handle, '@') AS handle, g.avatar, g.status, t.code, t.checked_in_at AS checkedInAt
       FROM event_guests g LEFT JOIN event_tickets t ON t.event_id = g.event_id AND t.account_id = g.account_id
       WHERE g.event_id = ? AND g.status = 'going' ORDER BY t.checked_in_at IS NULL DESC, lower(g.handle) ASC LIMIT 2000`,
    ).bind(id).all<{ accountId: string; handle: string; avatar: string; status: string; code: string | null; checkedInAt: number | null }>();
    const guests = results.map((r) => ({ ...r, short: r.code ? r.code.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase() : null, code: undefined }));
    return json(req, { going: guests.length, checkedIn: guests.filter((g) => g.checkedInAt).length, guests });
  }

  if (rest[1] === "checkin" && m === "POST") {
    const b = await readJson(req);
    // accept the whole scanned text: a ticket link (…?ticket=CODE), a bare code, or the 8-char number
    const rawCode = typeof b?.code === "string" ? b.code.trim() : "";
    const fromLink = rawCode.match(/[?&]ticket=([A-Za-z0-9_-]{20,40})/)?.[1];
    const code = fromLink ?? (/^[A-Za-z0-9_-]{20,40}$/.test(rawCode) ? rawCode : null);
    const short = typeof b?.short === "string" ? b.short.replace(/[^A-Za-z0-9]/g, "").toUpperCase() : "";
    const accountId = typeof b?.accountId === "string" ? b.accountId : "";
    type T = { code: string; event_id: string; account_id: string; handle: string; checked_in_at: number | null };
    let t: T | null = null;
    if (code) {
      t = await env.DB.prepare("SELECT code, event_id, account_id, handle, checked_in_at FROM event_tickets WHERE code = ?").bind(code).first<T>();
      if (t && t.event_id !== id) {
        const other = await env.DB.prepare("SELECT title FROM user_events WHERE id = ?").bind(t.event_id).first<{ title: string }>();
        return json(req, { result: "wrong_event", holder: t.handle.replace(/^@/, ""), eventTitle: other?.title ?? "" });
      }
    } else if (short.length === 8) {
      const { results } = await env.DB.prepare("SELECT code, event_id, account_id, handle, checked_in_at FROM event_tickets WHERE event_id = ?").bind(id).all<T>();
      t = results.find((x) => x.code.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase() === short) ?? null;
    } else if (accountId) {
      t = await env.DB.prepare("SELECT code, event_id, account_id, handle, checked_in_at FROM event_tickets WHERE event_id = ? AND account_id = ?").bind(id, accountId).first<T>();
      if (!t) {
        // approved before tickets existed: give them one now (no email) so the check-in is recorded
        const g = await env.DB.prepare("SELECT handle, status FROM event_guests WHERE event_id = ? AND account_id = ?").bind(id, accountId).first<{ handle: string; status: string }>();
        if (g?.status === "going") {
          await env.DB.prepare("INSERT OR IGNORE INTO event_tickets (code, event_id, account_id, handle, created_at) VALUES (?, ?, ?, ?, ?)").bind(randomCode(), id, accountId, g.handle, Date.now()).run();
          t = await env.DB.prepare("SELECT code, event_id, account_id, handle, checked_in_at FROM event_tickets WHERE event_id = ? AND account_id = ?").bind(id, accountId).first<T>();
        }
      }
    } else return err(req, "invalid", 400);
    if (!t) return json(req, { result: "not_found" });
    const holder = t.handle.replace(/^@/, "");
    const g = await env.DB.prepare("SELECT status FROM event_guests WHERE event_id = ? AND account_id = ?").bind(id, t.account_id).first<{ status: string }>();
    if (row.cancelled || g?.status !== "going") return json(req, { result: "not_valid", holder });
    if (t.checked_in_at) return json(req, { result: "already", holder, at: t.checked_in_at });
    const at = Date.now();
    const r = await env.DB.prepare("UPDATE event_tickets SET checked_in_at = ? WHERE code = ? AND checked_in_at IS NULL").bind(at, t.code).run();
    if (!r.meta.changes) return json(req, { result: "already", holder, at }); // two scanners at once
    return json(req, { result: "checked_in", holder, at });
  }

  if (rest[1] === "invite" && m === "POST") {
    if (row.cancelled) return err(req, "cancelled", 409);
    if (row.ends_at < Date.now()) return err(req, "ended", 409);
    const b = await readJson(req);
    const kind = b?.kind === "ticket" ? "ticket" : "invite";
    const name = typeof b?.name === "string" ? b.name.trim().replace(/^@/, "").slice(0, 40) : "";
    const raw = Array.isArray(b?.emails) ? (b!.emails as unknown[]) : typeof b?.emails === "string" ? String(b.emails).split(/[\s,;]+/) : [];
    const emails = [...new Set(raw.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return err(req, "invalid", 400, { field: "emails" });
    if (emails.length > 25) return err(req, "too_many", 400);
    const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;
    const invalid = emails.filter((e) => !EMAIL_RE.test(e) || e.length > 254);
    const good = emails.filter((e) => !invalid.includes(e));
    const now = Date.now();
    const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM event_invites WHERE host_id = ? AND created_at > ?").bind(acc.id, now - 24 * HOUR).first<{ n: number }>();
    if ((today?.n ?? 0) + good.length > 200) return err(req, "daily_limit", 429);
    const sent: string[] = [];
    const skipped: string[] = [];
    for (const email of good) {
      const r = await env.DB.prepare("INSERT OR IGNORE INTO event_invites (event_id, email, kind, host_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(id, email, kind, acc.id, now).run();
      if (!r.meta.changes) {
        skipped.push(email); // already invited / ticketed for this event
        continue;
      }
      sent.push(email);
      ctx.waitUntil(kind === "ticket" ? grantTicket(env, id, email, name || email.split("@")[0]!) : mailInvite(env, id, email));
    }
    return json(req, { ok: true, kind, sent, skipped, invalid });
  }
  // host edits the event: same rules as create; the ticket design is kept unless new images come with it
  if (rest[1] === "update" && m === "POST") {
    if (row.cancelled) return err(req, "cancelled", 409);
    const b = await readJson(req, 16 * 1024);
    const p = parse(b);
    if (!p.ok) return err(req, "invalid", 400, { field: p.field });
    const v = p.v;
    const keep = (k: unknown, cur: string | null | undefined) => (k === undefined ? (cur ?? null) : (k as string | null));
    const cover = keep(b?.coverKey === undefined ? undefined : v.cover_key, row.cover_key);
    const art = keep(b?.artKey === undefined ? undefined : v.art_key, row.art_key);
    const body = keep(b?.bodyKey === undefined ? undefined : v.body_key, row.body_key);
    const theme = b?.theme === undefined ? row.theme : v.theme;
    const palette = b?.palette === undefined ? (row.palette ?? null) : (v.palette ?? null);
    await env.DB.prepare(
      `UPDATE user_events SET title = ?, description = ?, theme = ?, cover_key = ?, art_key = ?, body_key = ?, palette = ?, starts_at = ?, ends_at = ?, tz = ?, venue = ?, address = ?, lat = ?, lng = ?, virtual_url = ?, visibility = ?, price_usdc = ?, require_approval = ?, capacity = ? WHERE id = ?`,
    ).bind(v.title, v.description, theme, cover, art, body, palette, v.starts_at, v.ends_at, v.tz, v.venue, v.address, v.lat, v.lng, v.virtual_url, v.visibility, v.price_usdc, v.require_approval, v.capacity, id).run();
    const moved = row.starts_at !== v.starts_at || row.ends_at !== v.ends_at || row.venue !== v.venue || row.address !== v.address || row.lat !== v.lat || row.lng !== v.lng || row.virtual_url !== v.virtual_url;
    if (moved && b?.notify !== false) ctx.waitUntil(mailUpdate(env, id, row, v));
    const fresh = await one(env, id, acc.id);
    return json(req, { event: fresh ? out(fresh) : null, notified: moved && b?.notify !== false });
  }
  if (rest[1] === "cancel" && m === "POST") {
    await env.DB.prepare("UPDATE user_events SET cancelled = 1 WHERE id = ?").bind(id).run();
    return json(req, { ok: true });
  }
  return null;
}
