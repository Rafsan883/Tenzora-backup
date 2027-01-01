// GET/POST /api/cached?kind=genres|browse|search|details&key=...
// Public, user-independent data only (never profile/watchlist/etc).
// Server-side AniList/Jikan are blocked from Cloudflare, so this uses the
// same client-seed pattern as home-sections: GET serves last-good KV
// instantly; on miss the client does its existing live fetch and POSTs the
// result to seed KV for everyone. Empty never overwrites. Seed writes are
// gated (refused while KV is younger than half the kind TTL) to stay far
// under the KV free limit of 1,000 writes/day.

export const KINDS = {
  genres: { ttl: 7 * 24 * 3600, maxBytes: 32 * 1024 },
  browse: { ttl: 6 * 3600, maxBytes: 200 * 1024 },
  search: { ttl: 24 * 3600, maxBytes: 150 * 1024 },
  details: { ttl: 24 * 3600, maxBytes: 300 * 1024 },
};

async function hashKey(kind, key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}:${key}`));
  return `pub:v1:${kind}:${[...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40)}`;
}

function json(body, cacheable) {
  const headers = { 'Content-Type': 'application/json' };
  if (cacheable) {
    headers['Cache-Control'] = 'public, max-age=60, s-maxage=300, stale-while-revalidate=600';
    headers['CDN-Cache-Control'] = 'public, s-maxage=300, stale-while-revalidate=600';
  } else {
    headers['Cache-Control'] = 'no-store';
    headers['CDN-Cache-Control'] = 'no-store';
  }
  return new Response(JSON.stringify(body), { headers });
}

function parseParams(url) {
  const kind = url.searchParams.get('kind');
  const key = url.searchParams.get('key') || '';
  if (!KINDS[kind] || !key || key.length > 500) return null;
  return { kind, key, spec: KINDS[kind] };
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const params = parseParams(url);
  if (!params || !env.ANIKO_CACHE) return json({ success: false }, false);
  // Edge Cache API: repeat hits in a colo skip Function+KV entirely.
  const edgeKey = new Request(url.toString(), { method: 'GET' });
  try {
    const edgeHit = await caches.default.match(edgeKey);
    if (edgeHit) return edgeHit;
  } catch { /* Cache API unavailable (local dev) */ }
  try {
    const raw = await env.ANIKO_CACHE.get(await hashKey(params.kind, params.key));
    const blob = raw ? JSON.parse(raw) : null;
    if (!blob?.data) return json({ success: false, cached: 'miss' }, false);
    const age = (Date.now() - blob.fetchedAt) / 1000;
    const res = json({ success: true, data: blob.data, cached: age < params.spec.ttl ? 'fresh' : 'stale', fetchedAt: blob.fetchedAt }, true);
    if (typeof caches !== 'undefined') waitUntil?.(caches.default.put(edgeKey, res.clone()).catch(() => {}));
    return res;
  } catch {
    return json({ success: false }, false);
  }
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  const params = parseParams(url);
  if (!params || !env.ANIKO_CACHE) return json({ success: false }, false);
  try {
    const text = await request.text();
    if (text.length > params.spec.maxBytes) return json({ success: false, seeded: false, reason: 'too-large' }, false);
    const body = JSON.parse(text);
    const data = body?.data;
    const hasData = Array.isArray(data) ? data.length > 0
      : data && typeof data === 'object' ? (Array.isArray(data.media) ? data.media.length > 0 : Object.keys(data).length > 0)
      : false;
    if (!hasData) return json({ success: false, seeded: false }, false);
    const kvKey = await hashKey(params.kind, params.key);
    const raw = await env.ANIKO_CACHE.get(kvKey);
    const cached = raw ? JSON.parse(raw) : null;
    const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
    // Anti-churn gate: at most ~2 writes per key per TTL window.
    if (cached?.data && age < params.spec.ttl / 2) return json({ success: true, seeded: false }, false);
    await env.ANIKO_CACHE.put(kvKey, JSON.stringify({ fetchedAt: Date.now(), data }), { expirationTtl: params.spec.ttl * 4 });
    return json({ success: true, seeded: true }, false);
  } catch {
    return json({ success: false }, false);
  }
}
