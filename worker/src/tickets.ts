/**
 * Event tickets: one per approved guest. The ticket code is the secret inside the QR, the email and the wallet passes.
 *
 *   GET  /api/tickets/mine?event=<id>       signed in: my ticket for that event (or 404)
 *   GET  /api/tickets/:code                 ticket + event (anyone holding the code; host sees check-in state)
 *   GET  /api/tickets/:code/qr.png          QR image (used by the email and the app)
 *   GET  /api/tickets/:code/pass.pkpass     Apple Wallet pass   (needs APPLE_PASS_* secrets)
 *   GET  /api/tickets/:code/google          → Save to Google Wallet (needs GOOGLE_WALLET_* secrets)
 *   GET  /api/tickets/:code/wallet          smart link: iPhone/iPad/Mac Safari → Apple pass, Android → Google Wallet,
 *                                           anything else → a small page with both (+ the QR)
 *   GET  /api/tickets/list                  signed in: all my tickets (profile)
 *   POST /api/tickets/:code/checkin         host only: mark the guest as arrived
 *
 * Apple Wallet secrets: APPLE_PASS_TYPE_ID, APPLE_TEAM_ID, APPLE_PASS_CERT (PEM), APPLE_PASS_KEY (PKCS#8 PEM), APPLE_WWDR_CERT (PEM)
 * Google Wallet secrets: GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SA_EMAIL, GOOGLE_WALLET_SA_KEY (PKCS#8 PEM)
 */
import { blobGet } from "./blob";
import { encode as qrEncode } from "uqr";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { getAccount } from "./auth";
import { err, json } from "./http";
import { sendMail } from "./mail";
import { paletteFor, ticketArt } from "./ticketArt";

declare global {
  interface Env {
    APPLE_PASS_TYPE_ID?: string;
    APPLE_TEAM_ID?: string;
    APPLE_PASS_CERT?: string;
    APPLE_PASS_KEY?: string;
    APPLE_WWDR_CERT?: string;
    GOOGLE_WALLET_ISSUER_ID?: string;
    GOOGLE_WALLET_SA_EMAIL?: string;
    GOOGLE_WALLET_SA_KEY?: string;
  }
}

type Ticket = { code: string; event_id: string; account_id: string; handle: string; created_at: number; emailed_at: number | null; checked_in_at: number | null };
type Ev = { id: string; account_id: string; host_handle: string; title: string; theme: string; palette: string | null; cover_key?: string | null; body_key?: string | null; art_key?: string | null; description: string; starts_at: number; ends_at: number; tz: string; venue: string; address: string; lat: number | null; lng: number | null; virtual_url: string; price_usdc: number; cancelled: number };

export const appleWalletOn = (env: Env) => !!(env.APPLE_PASS_TYPE_ID && env.APPLE_TEAM_ID && env.APPLE_PASS_CERT && env.APPLE_PASS_KEY && env.APPLE_WWDR_CERT);
export const googleWalletOn = (env: Env) => !!(env.GOOGLE_WALLET_ISSUER_ID && env.GOOGLE_WALLET_SA_EMAIL && env.GOOGLE_WALLET_SA_KEY);
const appUrl = (env: Env) => (env.APP_URL || "https://app.useopinion.io").replace(/\/$/, "");
export const ticketLink = (env: Env, code: string) => `${appUrl(env)}/?ticket=${code}`;
const clean = (h: string) => h.replace(/^@/, "");
/** Human-readable ticket number (letters/digits only). */
const shortCode = (code: string) => code.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();

// ───────────────────────── PNG (grayscale) + QR ─────────────────────────
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(...parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const ascii = (s: string) => new TextEncoder().encode(s);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const w = cs.writable.getWriter();
  w.write(data);
  w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
/** pixels: one byte per pixel (0 = black, 255 = white), row-major. */
async function png(width: number, height: number, pixels: Uint8Array): Promise<Uint8Array> {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1); // filter byte 0
  const chunk = (type: string, body: Uint8Array) => concat([u32(body.length), ascii(type), body, u32(crc32(ascii(type), body))]);
  const ihdr = concat([u32(width), u32(height), new Uint8Array([8, 0, 0, 0, 0])]); // 8-bit grayscale
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array())]);
}
export async function qrPng(text: string, scale = 8, quiet = 4): Promise<Uint8Array> {
  const q = qrEncode(text, { ecc: "M", border: 0 });
  const n = q.size + quiet * 2;
  const w = n * scale;
  const px = new Uint8Array(w * w).fill(255);
  for (let y = 0; y < q.size; y++)
    for (let x = 0; x < q.size; x++)
      if (q.data[y]![x]) for (let dy = 0; dy < scale; dy++) px.fill(0, ((y + quiet) * scale + dy) * w + (x + quiet) * scale, ((y + quiet) * scale + dy) * w + (x + quiet + 1) * scale);
  return png(w, w, px);
}
/** Wallet icon: white ring on black (the OPINION "O"). */
async function iconPng(size: number): Promise<Uint8Array> {
  const px = new Uint8Array(size * size);
  const c = (size - 1) / 2;
  const ro = size * 0.36;
  const ri = size * 0.22;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      px[y * size + x] = d <= ro && d >= ri ? 255 : 0;
    }
  return png(size, size, px);
}

// ───────────────────────── tickets ─────────────────────────
export function randomCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_");
}
const fmtWhen = (e: Ev) => {
  const opts: Intl.DateTimeFormatOptions = { timeZone: e.tz || "UTC", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  try {
    return `${new Date(e.starts_at).toLocaleString("en-GB", opts)} – ${new Date(e.ends_at).toLocaleString("en-GB", { timeZone: e.tz || "UTC", hour: "2-digit", minute: "2-digit" })} (${e.tz || "UTC"})`;
  } catch {
    return new Date(e.starts_at).toUTCString();
  }
};
/** Venue (and "+ online" for hybrid events); online-only events say "Online". */
const where = (e: Ev) => (e.lat !== null && e.lng !== null ? [e.venue, e.address].filter(Boolean).join(", ") + (e.virtual_url ? " · also online" : "") : e.virtual_url ? "Online" : [e.venue, e.address].filter(Boolean).join(", "));
const provider = (u: string) => {
  try {
    const h = new URL(u).hostname.replace(/^www\./, "");
    return /zoom\.(us|com)$/.test(h) ? "Zoom" : h === "meet.google.com" ? "Google Meet" : /teams\.(microsoft|live)\.com$/.test(h) ? "Microsoft Teams" : h;
  } catch {
    return "Link";
  }
};

/** Create (or reuse) the guest's ticket and email it once. Safe to call repeatedly; never throws. */
export async function issueTicket(env: Env, eventId: string, accountId: string, to?: { email: string; handle: string }): Promise<void> {
  try {
    const ev = await env.DB.prepare("SELECT * FROM user_events WHERE id = ?").bind(eventId).first<Ev>();
    const acc = to ?? (await env.DB.prepare("SELECT handle, email FROM accounts WHERE id = ?").bind(accountId).first<{ handle: string; email: string | null }>());
    if (!ev || !acc || ev.cancelled) return;
    await env.DB.prepare("INSERT OR IGNORE INTO event_tickets (code, event_id, account_id, handle, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(randomCode(), eventId, accountId, acc.handle, Date.now()).run();
    const t = await env.DB.prepare("SELECT * FROM event_tickets WHERE event_id = ? AND account_id = ?").bind(eventId, accountId).first<Ticket>();
    if (!t || t.emailed_at || !acc.email) return;
    // the Apple Wallet pass rides along as a file: iPhone Mail shows it with an "Add to Apple Wallet" button
    let attachments: { filename: string; type: string; content: Uint8Array }[] | undefined;
    if (appleWalletOn(env)) {
      try {
        attachments = [{ filename: "ticket.pkpass", type: "application/vnd.apple.pkpass", content: await pkpass(env, ev, t) }];
      } catch (e) {
        console.error(JSON.stringify({ msg: "pkpass_attach_failed", error: String(e) }));
      }
    }
    const msg = { to: acc.email, from: env.MAIL_FROM_HELLO ?? env.EMAIL_FROM, ...(env.MAIL_REPLY_TO ? { replyTo: env.MAIL_REPLY_TO } : {}), ...ticketEmail(env, ev, t) };
    let sent: boolean;
    try {
      sent = await sendMail(env, { ...msg, attachments });
    } catch (e) {
      if (!attachments) throw e;
      console.error(JSON.stringify({ msg: "ticket_mail_attachment_rejected", error: String(e) }));
      sent = await sendMail(env, msg); // never lose the ticket over the wallet file: the "Add to Wallet" button still works
    }
    if (sent) await env.DB.prepare("UPDATE event_tickets SET emailed_at = ? WHERE code = ?").bind(Date.now(), t.code).run();
  } catch (e) {
    console.error(JSON.stringify({ msg: "ticket_issue_failed", error: String(e) }));
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function ticketEmail(env: Env, ev: Ev, t: Ticket): { subject: string; text: string; html: string } {
  const app = appUrl(env);
  const link = ticketLink(env, t.code);
  const qr = `${app}/api/tickets/${t.code}/qr.png`;
  const apple = appleWalletOn(env) ? `${app}/api/tickets/${t.code}/pass.pkpass` : null;
  const google = googleWalletOn(env) ? `${app}/api/tickets/${t.code}/google` : null;
  const wallet = apple || google ? `${app}/api/tickets/${t.code}/wallet` : null;
  const when = fmtWhen(ev);
  const place = where(ev);
  const text = [
    `You're in! @${clean(t.handle)}, your ticket for "${ev.title}" is ready.`,
    "",
    `When: ${when}`,
    `Where: ${place}`,
    ev.virtual_url ? `Join online (${provider(ev.virtual_url)}): ${ev.virtual_url}` : "",
    `Host: @${clean(ev.host_handle)}`,
    ev.price_usdc > 0 ? `Price: ${ev.price_usdc} USDC (pay the host)` : "",
    "",
    `Show this QR at the door: ${link}`,
    apple ? `Add to Apple Wallet: ${apple}` : "",
    google ? `Add to Google Wallet: ${google}` : "",
    "",
    "— OPINION",
  ].filter((l, i, a) => l || a[i - 1]).join("\n");
  const btn = (href: string, label: string, dark = false) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:4px 6px 4px 0;padding:11px 18px;border-radius:12px;font:600 14px/1 -apple-system,Segoe UI,Inter,Arial,sans-serif;text-decoration:none;${dark ? "background:#000;color:#fff;border:1px solid #333" : "background:#fff;color:#000"}">${label}</a>`;
  const html = `<!doctype html><html><body style="margin:0;background:#0b0c0f;padding:24px 12px;font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;color:#e8e9ed">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:460px;background:#15171c;border:1px solid #2a2d35;border-radius:22px;overflow:hidden" cellpadding="0" cellspacing="0">
<tr><td><img src="${esc(`${app}/api/tickets/art/${ev.id}.png?w=s`)}" width="460" alt="" style="display:block;width:100%;height:auto"></td></tr>
<tr><td style="padding:22px 24px 4px;font:700 12px/1 -apple-system,Inter,Arial;letter-spacing:.25em;color:#8b8f99">OPINION · TICKET</td></tr>
<tr><td style="padding:10px 24px 0;font:700 26px/1.15 -apple-system,Inter,Arial;color:#fff">${esc(ev.title)}</td></tr>
<tr><td style="padding:8px 24px 0;font-size:14px;color:#c9ccd3">You're in, @${esc(clean(t.handle))} 🎉</td></tr>
<tr><td align="center" style="padding:20px 24px 6px"><a href="${esc(link)}"><img src="${esc(qr)}" width="220" height="220" alt="Ticket QR code" style="display:block;border-radius:14px;background:#fff"></a></td></tr>
<tr><td align="center" style="padding:0 24px 14px;font:12px/1.4 ui-monospace,Menlo,monospace;color:#8b8f99">${esc(shortCode(t.code))}</td></tr>
<tr><td style="padding:0 24px">
<table role="presentation" width="100%" style="border-top:1px solid #2a2d35" cellpadding="0" cellspacing="0">
<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">WHEN</td></tr><tr><td style="font-size:15px;color:#fff">${esc(when)}</td></tr>
<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">WHERE</td></tr><tr><td style="font-size:15px;color:#fff">${esc(place)}</td></tr>
${ev.virtual_url ? `<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">JOIN ONLINE</td></tr><tr><td style="font-size:15px"><a href="${esc(ev.virtual_url)}" style="color:#14f195;text-decoration:none">${esc(provider(ev.virtual_url))} · ${esc(ev.virtual_url.replace(/^https?:\/\//, "").slice(0, 60))}</a></td></tr>` : ""}
<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">HOST</td></tr><tr><td style="font-size:15px;color:#fff">@${esc(clean(ev.host_handle))}</td></tr>
${ev.price_usdc > 0 ? `<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">PRICE</td></tr><tr><td style="font-size:15px;color:#fff">${ev.price_usdc} USDC · pay the host</td></tr>` : ""}
</table></td></tr>
<tr><td style="padding:20px 24px 8px">${wallet ? btn(wallet, "Add to Wallet", true) : ""}${btn(link, "View ticket")}</td></tr>
${apple || google ? `<tr><td style="padding:0 24px 6px;font-size:12px;color:#8b8f99">${apple ? `iPhone: tap the attached <b>ticket.pkpass</b> or ` : ""}${[apple && `<a href="${esc(apple)}" style="color:#8b8f99">Apple Wallet</a>`, google && `<a href="${esc(google)}" style="color:#8b8f99">Google Wallet</a>`].filter(Boolean).join(" · ")}</td></tr>` : ""}
<tr><td style="padding:6px 24px 22px;font-size:12px;color:#6b6f79">Show the QR at the door. It works once per guest.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `🎟️ Your ticket: ${ev.title}`, text, html };
}

/** Host stamps a ticket for an email address: approved straight away, ticket emailed. Works without an OPINION account. */
export async function grantTicket(env: Env, eventId: string, email: string, name: string): Promise<void> {
  try {
    const acc = await env.DB.prepare("SELECT id, handle FROM accounts WHERE lower(email) = ?").bind(email).first<{ id: string; handle: string }>();
    const accountId = acc?.id ?? `email:${email}`;
    const handle = acc?.handle ?? name;
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO event_guests (event_id, account_id, handle, avatar, status, created_at, updated_at) VALUES (?, ?, ?, '', 'going', ?, ?) ON CONFLICT (event_id, account_id) DO UPDATE SET status = 'going', updated_at = excluded.updated_at",
    ).bind(eventId, accountId, handle, now, now).run();
    await issueTicket(env, eventId, accountId, { email, handle });
  } catch (e) {
    console.error(JSON.stringify({ msg: "grant_ticket_failed", error: String(e) }));
  }
}

/** "You're invited" email with the event art and a Register button. */
export async function mailInvite(env: Env, eventId: string, email: string): Promise<void> {
  try {
    const ev = await env.DB.prepare("SELECT * FROM user_events WHERE id = ?").bind(eventId).first<Ev & { description: string }>();
    if (!ev || ev.cancelled) return;
    const app = appUrl(env);
    const link = `${app}/?event=${ev.id}`;
    const art = `${app}/api/tickets/art/${ev.id}.png?w=s`;
    const when = fmtWhen(ev);
    const place = where(ev);
    const text = `@${clean(ev.host_handle)} invited you to "${ev.title}".\n\nWhen: ${when}\nWhere: ${place}\n${ev.description ? `\n${ev.description.slice(0, 600)}\n` : ""}\nView and register: ${link}\n\n— OPINION`;
    const html = `<!doctype html><html><body style="margin:0;background:#0b0c0f;padding:24px 12px;font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;color:#e8e9ed">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:460px;background:#15171c;border:1px solid #2a2d35;border-radius:22px;overflow:hidden" cellpadding="0" cellspacing="0">
<tr><td><img src="${esc(art)}" width="460" alt="" style="display:block;width:100%;height:auto"></td></tr>
<tr><td style="padding:20px 24px 4px;font:700 12px/1 -apple-system,Inter,Arial;letter-spacing:.25em;color:#8b8f99">YOU'RE INVITED</td></tr>
<tr><td style="padding:10px 24px 0;font:700 26px/1.15 -apple-system,Inter,Arial;color:#fff">${esc(ev.title)}</td></tr>
<tr><td style="padding:8px 24px 0;font-size:14px;color:#c9ccd3">@${esc(clean(ev.host_handle))} invited you</td></tr>
<tr><td style="padding:16px 24px 0"><table role="presentation" width="100%" style="border-top:1px solid #2a2d35" cellpadding="0" cellspacing="0">
<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">WHEN</td></tr><tr><td style="font-size:15px;color:#fff">${esc(when)}</td></tr>
<tr><td style="padding:12px 0 4px;font-size:12px;color:#8b8f99">WHERE</td></tr><tr><td style="font-size:15px;color:#fff">${esc(place)}</td></tr>
${ev.description ? `<tr><td style="padding:14px 0 0;font-size:14px;line-height:1.5;color:#c9ccd3">${esc(ev.description.slice(0, 600)).replace(/\n/g, "<br>")}</td></tr>` : ""}
</table></td></tr>
<tr><td style="padding:20px 24px 22px"><a href="${esc(link)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#fff;color:#000;font:600 15px/1 -apple-system,Inter,Arial;text-decoration:none">View &amp; register</a></td></tr>
</table></td></tr></table></body></html>`;
    await sendMail(env, { to: email, from: env.MAIL_FROM_HELLO ?? env.EMAIL_FROM, ...(env.MAIL_REPLY_TO ? { replyTo: env.MAIL_REPLY_TO } : {}), subject: `You're invited: ${ev.title}`, text, html });
  } catch (e) {
    console.error(JSON.stringify({ msg: "invite_mail_failed", error: String(e) }));
  }
}

// ───────────────────────── Apple Wallet (.pkpass) ─────────────────────────
const pemToDer = (pem: string) => {
  const b = atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
};
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Minimal ZIP (stored, no compression) — all a .pkpass needs. */
function zip(files: [string, Uint8Array][]): Uint8Array {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const le = (n: number, bytes: number) => {
    const a = new Uint8Array(bytes);
    for (let i = 0; i < bytes; i++) a[i] = (n >>> (8 * i)) & 255;
    return a;
  };
  for (const [name, data] of files) {
    const nm = ascii(name);
    const crc = crc32(data);
    const head = concat([le(0x04034b50, 4), le(20, 2), le(0, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nm.length, 2), le(0, 2), nm]);
    local.push(head, data);
    central.push(concat([le(0x02014b50, 4), le(20, 2), le(20, 2), le(0, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nm.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(offset, 4), nm]));
    offset += head.length + data.length;
  }
  const cd = concat(central);
  return concat([...local, cd, le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(cd.length, 4), le(offset, 4), le(0, 2)]);
}

/** PKCS#7 detached signature of manifest.json with the Pass Type ID certificate (+ Apple WWDR intermediate). */
export async function signManifest(manifest: Uint8Array, certPem: string, keyPem: string, wwdrPem: string): Promise<Uint8Array> {
  pkijs.setEngine("workers", new pkijs.CryptoEngine({ name: "workers", crypto }) as unknown as Parameters<typeof pkijs.setEngine>[1]);
  const cert = pkijs.Certificate.fromBER(pemToDer(certPem));
  const wwdr = pkijs.Certificate.fromBER(pemToDer(wwdrPem));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(keyPem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.digest("SHA-256", manifest);
  const signedAttrs = new pkijs.SignedAndUnsignedAttributes({
    type: 0,
    attributes: [
      new pkijs.Attribute({ type: "1.2.840.113549.1.9.3", values: [new asn1js.ObjectIdentifier({ value: "1.2.840.113549.1.7.1" })] }),
      new pkijs.Attribute({ type: "1.2.840.113549.1.9.5", values: [new asn1js.UTCTime({ valueDate: new Date() })] }),
      new pkijs.Attribute({ type: "1.2.840.113549.1.9.4", values: [new asn1js.OctetString({ valueHex: digest })] }),
    ],
  });
  const sd = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: "1.2.840.113549.1.7.1" }),
    signerInfos: [new pkijs.SignerInfo({ version: 1, sid: new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber }), signedAttrs })],
    certificates: [cert, wwdr],
  });
  await sd.sign(key, 0, "SHA-256");
  const ci = new pkijs.ContentInfo({ contentType: "1.2.840.113549.1.7.2", content: sd.toSchema(true) });
  return new Uint8Array(ci.toSchema().toBER(false));
}

async function pkpass(env: Env, ev: Ev, t: Ticket): Promise<Uint8Array> {
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: env.APPLE_PASS_TYPE_ID,
    teamIdentifier: env.APPLE_TEAM_ID,
    serialNumber: t.code,
    organizationName: "OPINION",
    description: `Ticket · ${ev.title}`,
    logoText: "OPINION",
    foregroundColor: "rgb(255,255,255)",
    backgroundColor: "rgb(14,15,18)",
    labelColor: "rgb(139,143,153)",
    relevantDate: new Date(ev.starts_at).toISOString(),
    expirationDate: new Date(ev.ends_at + 6 * 3600_000).toISOString(),
    ...(ev.lat !== null && ev.lng !== null ? { locations: [{ latitude: ev.lat, longitude: ev.lng, relevantText: `${ev.title} is here` }] } : {}),
    barcodes: [{ format: "PKBarcodeFormatQR", message: ticketLink(env, t.code), messageEncoding: "iso-8859-1", altText: shortCode(t.code) }],
    eventTicket: {
      primaryFields: [{ key: "event", label: "EVENT", value: ev.title }],
      secondaryFields: [{ key: "when", label: "WHEN", value: new Date(ev.starts_at).toISOString(), dateStyle: "PKDateStyleMedium", timeStyle: "PKDateStyleShort" }],
      auxiliaryFields: [{ key: "where", label: "WHERE", value: where(ev) || "—" }, { key: "guest", label: "GUEST", value: `@${clean(t.handle)}` }],
      backFields: [
        { key: "host", label: "Host", value: `@${clean(ev.host_handle)}` },
        ...(ev.description ? [{ key: "about", label: "About", value: ev.description.slice(0, 1500) }] : []),
        { key: "link", label: "Ticket", value: ticketLink(env, t.code) },
      ],
    },
  };
  const files: [string, Uint8Array][] = [
    ["pass.json", ascii(JSON.stringify(pass))],
    ["icon.png", await iconPng(29)],
    ["icon@2x.png", await iconPng(58)],
    ["icon@3x.png", await iconPng(87)],
    ["logo.png", await iconPng(50)],
    ["logo@2x.png", await iconPng(100)],
    ["strip.png", await ticketArt(paletteFor(ev.palette, ev.theme), ev.id, 375, 123)],
    ["strip@2x.png", await ticketArt(paletteFor(ev.palette, ev.theme), ev.id, 750, 246)],
  ];
  const manifest: Record<string, string> = {};
  for (const [name, data] of files) manifest[name] = hex(await crypto.subtle.digest("SHA-1", data));
  const man = ascii(JSON.stringify(manifest));
  const sig = await signManifest(man, env.APPLE_PASS_CERT!, env.APPLE_PASS_KEY!, env.APPLE_WWDR_CERT!);
  return zip([...files, ["manifest.json", man], ["signature", sig]]);
}

// ───────────────────────── Google Wallet ─────────────────────────
const b64url = (b: Uint8Array | string) => btoa(typeof b === "string" ? unescape(encodeURIComponent(b)) : String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function googleSaveUrl(env: Env, ev: Ev, t: Ticket): Promise<string> {
  const issuer = env.GOOGLE_WALLET_ISSUER_ID!;
  const classId = `${issuer}.opinion_event_${ev.id.replace(/-/g, "")}`;
  const objectId = `${issuer}.opinion_ticket_${t.code.replace(/[^A-Za-z0-9_]/g, "_")}`;
  const lang = (v: string) => ({ defaultValue: { language: "en-US", value: v } });
  const payload = {
    iss: env.GOOGLE_WALLET_SA_EMAIL,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(Date.now() / 1000),
    origins: [appUrl(env)],
    payload: {
      eventTicketClasses: [
        {
          id: classId,
          issuerName: "OPINION",
          reviewStatus: "UNDER_REVIEW",
          eventName: lang(ev.title),
          ...(ev.venue || ev.address ? { venue: { name: lang(ev.venue || "Venue"), address: lang(ev.address || ev.venue) } } : {}),
          dateTime: { start: new Date(ev.starts_at).toISOString(), end: new Date(ev.ends_at).toISOString() },
          hexBackgroundColor: "#0e0f12",
        },
      ],
      eventTicketObjects: [
        {
          id: objectId,
          classId,
          state: "ACTIVE",
          ticketHolderName: `@${clean(t.handle)}`,
          ticketNumber: shortCode(t.code),
          barcode: { type: "QR_CODE", value: ticketLink(env, t.code), alternateText: shortCode(t.code) },
          ...(ev.lat !== null && ev.lng !== null ? { locations: [{ latitude: ev.lat, longitude: ev.lng }] } : {}),
        },
      ],
    },
  };
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(env.GOOGLE_WALLET_SA_KEY!.replace(/\\n/g, "\n")), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, ascii(`${head}.${body}`)));
  return `https://pay.google.com/gp/v/save/${head}.${body}.${b64url(sig)}`;
}

// ───────────────────────── routes ─────────────────────────
async function load(env: Env, code: string) {
  const t = await env.DB.prepare("SELECT * FROM event_tickets WHERE code = ?").bind(code).first<Ticket>();
  if (!t) return null;
  const ev = await env.DB.prepare("SELECT * FROM user_events WHERE id = ?").bind(t.event_id).first<Ev>();
  const g = await env.DB.prepare("SELECT status FROM event_guests WHERE event_id = ? AND account_id = ?").bind(t.event_id, t.account_id).first<{ status: string }>();
  return ev ? { t, ev, valid: g?.status === "going" && !ev.cancelled } : null;
}
const ticketOut = (env: Env, t: Ticket, ev: Ev, valid: boolean, isHost: boolean) => ({
  code: t.code,
  short: shortCode(t.code),
  holder: clean(t.handle),
  valid,
  checkedInAt: t.checked_in_at,
  isHost,
  qr: `/api/tickets/${t.code}/qr.png`,
  cover: ev.cover_key ? `/api/media/${ev.cover_key}` : null,
  body: ev.body_key ? `/api/media/${ev.body_key}` : null,
  wallet: appleWalletOn(env) || googleWalletOn(env) ? `/api/tickets/${t.code}/wallet` : null,
  appleWallet: appleWalletOn(env) ? `/api/tickets/${t.code}/pass.pkpass` : null,
  googleWallet: googleWalletOn(env) ? `/api/tickets/${t.code}/google` : null,
  art: `/api/tickets/art/${ev.id}.png`,
  event: { id: ev.id, title: ev.title, host: clean(ev.host_handle), startsAt: ev.starts_at, endsAt: ev.ends_at, tz: ev.tz, venue: ev.venue, address: ev.address, lat: ev.lat, lng: ev.lng, virtualUrl: ev.virtual_url, priceUsdc: ev.price_usdc, cancelled: !!ev.cancelled },
});

export async function handleTickets(req: Request, env: Env, url: URL, path: string, m: string): Promise<Response | null> {
  if (!path.startsWith("/api/tickets/")) return null;
  const rest = path.slice("/api/tickets/".length).split("/");

  if (rest[0] === "mine" && m === "GET") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const ev = url.searchParams.get("event") ?? "";
    let t = await env.DB.prepare("SELECT code FROM event_tickets WHERE event_id = ? AND account_id = ?").bind(ev, acc.id).first<{ code: string }>();
    if (!t) {
      // approved before tickets existed (or the issue job hasn't run yet): issue it now
      const g = await env.DB.prepare("SELECT status FROM event_guests WHERE event_id = ? AND account_id = ?").bind(ev, acc.id).first<{ status: string }>();
      if (g?.status !== "going") return err(req, "not_found", 404);
      await issueTicket(env, ev, acc.id);
      t = await env.DB.prepare("SELECT code FROM event_tickets WHERE event_id = ? AND account_id = ?").bind(ev, acc.id).first<{ code: string }>();
      if (!t) return err(req, "not_found", 404);
    }
    const l = await load(env, t.code);
    return l ? json(req, { ticket: ticketOut(env, l.t, l.ev, l.valid, false) }) : err(req, "not_found", 404);
  }

  const art = rest[0] === "art" ? (rest[1] ?? "").match(/^([0-9a-f-]{36})\.png$/) : null;
  if (art && m === "GET") {
    const ev = await env.DB.prepare("SELECT id, theme, palette, art_key FROM user_events WHERE id = ?").bind(art[1]).first<{ id: string; theme: string; palette: string | null; art_key: string | null }>();
    if (!ev) return err(req, "not_found", 404);
    // the host's own design (rendered on their device when the event was created) beats the generated art
    if (ev.art_key) {
      const o = await blobGet(env, ev.art_key);
      if (o) return new Response(o.body, { headers: { "content-type": o.type, "cache-control": "public, max-age=86400" } });
    }
    const wide = url.searchParams.get("w") === "s" ? [600, 200] : [900, 300];
    return new Response(await ticketArt(paletteFor(ev.palette, ev.theme), ev.id, wide[0], wide[1]), {
      headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" },
    });
  }

  if (rest[0] === "list" && m === "GET") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    const { results } = await env.DB.prepare(
      "SELECT t.code FROM event_tickets t JOIN user_events e ON e.id = t.event_id WHERE t.account_id = ? AND e.ends_at > ? ORDER BY e.starts_at ASC LIMIT 50",
    ).bind(acc.id, Date.now() - 30 * 24 * 3600_000).all<{ code: string }>();
    const out = [];
    for (const r of results) {
      const l = await load(env, r.code);
      if (l) out.push(ticketOut(env, l.t, l.ev, l.valid, false));
    }
    return json(req, { tickets: out });
  }

  const code = rest[0] ?? "";
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(code)) return err(req, "not_found", 404);

  if (rest[1] === "qr.png" && m === "GET") {
    const t = await env.DB.prepare("SELECT code FROM event_tickets WHERE code = ?").bind(code).first();
    if (!t) return err(req, "not_found", 404);
    return new Response(await qrPng(ticketLink(env, code)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
  }

  const l = await load(env, code);
  if (!l) return err(req, "not_found", 404);

  if (rest.length === 1 && m === "GET") {
    const acc = await getAccount(req, env);
    return json(req, { ticket: ticketOut(env, l.t, l.ev, l.valid, !!acc && acc.id === l.ev.account_id) });
  }
  if (rest[1] === "pass.pkpass" && m === "GET") {
    if (!appleWalletOn(env)) return err(req, "apple_wallet_not_configured", 501);
    const body = await pkpass(env, l.ev, l.t);
    return new Response(body, { headers: { "content-type": "application/vnd.apple.pkpass", "content-disposition": `attachment; filename="opinion-ticket.pkpass"`, "cache-control": "no-store" } });
  }
  if (rest[1] === "google" && m === "GET") {
    if (!googleWalletOn(env)) return err(req, "google_wallet_not_configured", 501);
    return Response.redirect(await googleSaveUrl(env, l.ev, l.t), 302);
  }
  if (rest[1] === "wallet" && m === "GET") {
    const ua = req.headers.get("User-Agent") ?? "";
    const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua));
    const android = /Android/.test(ua);
    if (apple && appleWalletOn(env)) return Response.redirect(`${url.origin}/api/tickets/${code}/pass.pkpass`, 302);
    if (android && googleWalletOn(env)) return Response.redirect(`${url.origin}/api/tickets/${code}/google`, 302);
    const b = (href: string, label: string) => `<a href="${esc(href)}" style="display:block;margin:10px 0;padding:14px;border-radius:14px;background:#000;color:#fff;text-align:center;font-weight:600;text-decoration:none;border:1px solid #333">${label}</a>`;
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your ticket · ${esc(l.ev.title)}</title></head>
<body style="margin:0;background:#0b0c0f;color:#e8e9ed;font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box">
<main style="width:100%;max-width:380px;background:#15171c;border:1px solid #2a2d35;border-radius:22px;padding:22px">
<div style="font-size:11px;letter-spacing:.25em;color:#8b8f99">OPINION · TICKET</div><h1 style="font-size:24px;margin:8px 0 4px">${esc(l.ev.title)}</h1>
<div style="font-size:13px;color:#8b8f99">@${esc(clean(l.t.handle))} · ${esc(shortCode(l.t.code))}</div>
<img src="/api/tickets/${code}/qr.png" alt="Ticket QR" style="display:block;width:100%;max-width:260px;margin:18px auto;background:#fff;border-radius:14px">
${appleWalletOn(env) ? b(`/api/tickets/${code}/pass.pkpass`, "Add to Apple Wallet") : ""}${googleWalletOn(env) ? b(`/api/tickets/${code}/google`, "Add to Google Wallet") : ""}
${b(ticketLink(env, code), "Open in OPINION")}
</main></body></html>`;
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  if (rest[1] === "checkin" && m === "POST") {
    const acc = await getAccount(req, env);
    if (!acc) return err(req, "sign_in_required", 401);
    if (acc.id !== l.ev.account_id) return err(req, "forbidden", 403);
    if (!l.valid) return err(req, "not_valid", 409);
    if (l.t.checked_in_at) return err(req, "already_checked_in", 409, { at: l.t.checked_in_at, holder: clean(l.t.handle) });
    const at = Date.now();
    await env.DB.prepare("UPDATE event_tickets SET checked_in_at = ? WHERE code = ? AND checked_in_at IS NULL").bind(at, code).run();
    return json(req, { ok: true, at, holder: clean(l.t.handle) });
  }
  return null;
}
