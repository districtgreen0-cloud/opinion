/**
 * Image storage for memories photos and event art (cover / body / ticket picture).
 *
 * Backend, first one configured wins:
 *   1. Supabase Storage — secrets SUPABASE_URL + SUPABASE_SERVICE_KEY (the project's secret / service_role key),
 *      optional var SUPABASE_BUCKET (default "opinion"). The bucket stays PRIVATE: browsers never talk to Supabase,
 *      every image is served through /api/media/... on our own origin, so keys and URLs don't change.
 *      The bucket is created automatically on the first upload if it doesn't exist.
 *   2. Cloudflare R2 — the MEDIA binding (needs R2 enabled on the account).
 */

declare global {
  interface Env {
    MEDIA?: R2Bucket;
    SUPABASE_URL?: string;
    SUPABASE_SERVICE_KEY?: string;
    SUPABASE_BUCKET?: string;
  }
}

const IMMUTABLE = "public, max-age=31536000, immutable";

const supa = (env: Env) => (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY ? { base: env.SUPABASE_URL.replace(/\/+$/, ""), key: env.SUPABASE_SERVICE_KEY, bucket: env.SUPABASE_BUCKET || "opinion" } : null);
type Supa = NonNullable<ReturnType<typeof supa>>;

const auth = (s: Supa) => ({ apikey: s.key, Authorization: `Bearer ${s.key}` });
const objUrl = (s: Supa, key: string) => `${s.base}/storage/v1/object/${encodeURIComponent(s.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;

export const blobConfigured = (env: Env) => Boolean(supa(env) || env.MEDIA);
export const blobBackend = (env: Env) => (supa(env) ? "supabase" : env.MEDIA ? "r2" : "none");

async function ensureBucket(s: Supa) {
  const r = await fetch(`${s.base}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...auth(s), "Content-Type": "application/json" },
    body: JSON.stringify({ id: s.bucket, name: s.bucket, public: false, file_size_limit: 2 * 1024 * 1024, allowed_mime_types: ["image/webp", "image/jpeg", "image/png"] }),
  });
  if (!r.ok && r.status !== 409 && !/already exists/i.test(await r.text())) throw new Error(`supabase_bucket_${r.status}`);
}

export async function blobPut(env: Env, key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const s = supa(env);
  if (s) {
    const up = () =>
      fetch(objUrl(s, key), { method: "POST", headers: { ...auth(s), "Content-Type": contentType, "cache-control": "max-age=31536000", "x-upsert": "true" }, body: bytes });
    let r = await up();
    if (!r.ok) {
      const t = await r.text();
      if (/bucket not found/i.test(t) || r.status === 404) {
        await ensureBucket(s);
        r = await up();
        if (r.ok) return;
      }
      throw new Error(`supabase_put_${r.status}: ${t.slice(0, 200)}`);
    }
    return;
  }
  if (!env.MEDIA) throw new Error("media_not_configured");
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType, cacheControl: IMMUTABLE } });
}

/** Image bytes + content type, or null when missing (or storage unreachable). */
export async function blobGet(env: Env, key: string): Promise<{ body: ReadableStream; type: string; etag?: string } | null> {
  const s = supa(env);
  if (s) {
    const r = await fetch(`${s.base}/storage/v1/object/authenticated/${encodeURIComponent(s.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`, { headers: auth(s) });
    if (!r.ok || !r.body) return null;
    return { body: r.body, type: r.headers.get("content-type") ?? "image/jpeg", etag: r.headers.get("etag") ?? undefined };
  }
  if (!env.MEDIA) return null;
  try {
    const o = await env.MEDIA.get(key);
    return o ? { body: o.body, type: o.httpMetadata?.contentType ?? "image/jpeg", etag: o.httpEtag } : null;
  } catch {
    return null;
  }
}

export async function blobDelete(env: Env, keys: string[]): Promise<void> {
  if (!keys.length) return;
  const s = supa(env);
  if (s) {
    await fetch(`${s.base}/storage/v1/object/${encodeURIComponent(s.bucket)}`, { method: "DELETE", headers: { ...auth(s), "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: keys }) }).catch(() => {});
    return;
  }
  if (env.MEDIA) await env.MEDIA.delete(keys).catch(() => {});
}

export const MEDIA_CACHE = IMMUTABLE;
