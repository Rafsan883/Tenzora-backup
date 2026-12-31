// GET /api/watch-order?anilist_id=&mal_id=&kitsu_id=  (any one)
//
// Server-backed Watch Order franchise relations (2026-12-28).
//
// Why server-side: browser-direct AniList GraphQL returns 403 from
// many viewer IPs (verified), Jikan times out (20s+), and ani.zip is
// slow from the browser — so the Seasons/Watch-Order strip silently
// hid on One Piece / Dragon Ball Super / Attack on Titan / Demon
// Slayer even though the chain builder was correct. This Pages
// Function does the relation BFS at the edge, trying sources in
// order with per-request timeouts:
//
//   1. AniList GraphQL BFS (batched; may 403 from Cloudflare egress)
//   2. Kitsu media-relationships BFS (fast, rich roles, paginated)
//   3. Jikan relations, 1 level, last resort only
//
// Nodes are enriched from the D1 SEO catalog (env.DB, provider_*
// columns) so every card links by AniList id (or MAL id with
// isMAL:true); Kitsu nodes D1 cannot resolve fall back to ani.zip
// mappings (capped, parallel). Results are KV-cached in ANIKO_CACHE:
// 7 days when the BFS completed, 1 hour when partial, and an empty
// failure is never cached. Fail-soft: always JSON, never a 500 that
// could break the page — worst case {success:true, edges:[]} and the
// frontend falls back to its browser BFS.
//
// IMPORTANT: '/api/watch-order' must stay in LOCAL_FUNCTION_PATHS in
// functions/_middleware.js, otherwise /api/* is proxied to the
// metadata backend and this function never runs.

const ANILIST_GQL = 'https://graphql.anilist.co';
const KITSU_API = 'https://kitsu.io/api/edge';
const JIKAN_API = 'https://api.jikan.moe/v4';
const ANIZIP_API = 'https://api.ani.zip/mappings';

export const WATCH_ORDER_KV_PREFIX = 'watchorder:v3:';
// Tiered TTL: finished complete 24h (D1-first writes are cheap, so a
// newly announced sequel shows within a day), releasing/upcoming/
// genuine-single 24h, partial 1h.
export const KV_TTL_FINISHED = 24 * 60 * 60;
export const KV_TTL_ACTIVE = 24 * 60 * 60;
export const KV_TTL_PARTIAL = 60 * 60;
export function watchOrderTtl({complete, edges}) {
  if (!complete) return KV_TTL_PARTIAL;
  const active = !edges?.length || edges.some(e=>['RELEASING','NOT_YET_RELEASED'].includes(e.node?.status));
  return active ? KV_TTL_ACTIVE : KV_TTL_FINISHED;
}

export const MAX_NODES = 150;
const ANILIST_BATCH = 12;
const ANILIST_MAX_REQUESTS = 20;
const KITSU_PAGE_LIMIT = 20;
const KITSU_MAX_PAGES_PER_NODE = 10; // 200 relations from one hub
const KITSU_CONCURRENCY = 6;
const ANIZIP_MAX_RESOLVE = 100;
const ANIZIP_CONCURRENCY = 8;
const DEADLINE_MS = 22000;

const TIMEOUTS = { anilist: 5000, kitsu: 6000, jikan: 8000, anizip: 5000 };

// Kitsu media-relationship roles -> AniList relationType vocabulary
// (the frontend chain builder's vocabulary). adaptation / character /
// other are deliberately excluded. alternative_setting included (2026-12-29, +73 chains).
const KITSU_ROLE_MAP = {
  sequel: 'SEQUEL',
  prequel: 'PREQUEL',
  side_story: 'SIDE_STORY',
  parent_story: 'PARENT',
  spin_off: 'SPIN_OFF',
  spinoff: 'SPIN_OFF', // Kitsu's actual spelling (verified live, One Piece)
  alternative_version: 'ALTERNATIVE',
  alternative_setting: 'ALTERNATIVE',
  summary: 'SUMMARY',
  full_story: 'COMPILATION',
};
const RELATIONS = new Set(Object.values(KITSU_ROLE_MAP));
const FORMATS = new Set(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']);
// Kitsu subtypes whose relations can lead to further chain entries.
// Movie/OVA/special leaves are included as cards but not expanded
// (their parent edge is already captured) unless the franchise is
// small — this keeps a One Piece-scale BFS at a handful of Kitsu
// requests instead of one per movie.
const EXPAND_SUBTYPES = new Set(['TV', 'ONA', null]);

const validId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 1e12 ? n : null;
};

function normalizeFormat(f) {
  if (!f) return null;
  const norm = String(f).toUpperCase().replace(/[\s-]+/g, '_');
  return norm === 'TV_SPECIAL' ? 'SPECIAL' : norm;
}

function parseDate(s) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(s || ''));
  if (!m) return null;
  return { year: Number(m[1]), month: m[2] ? Number(m[2]) : null, day: m[3] ? Number(m[3]) : null };
}

/** fetch with a hard timeout; returns null on any failure. */
async function fetchJson(ctx, url, { timeout, ...init } = {}) {
  if (Date.now() > ctx.deadline) return null;
  const ms = Math.min(timeout || 5000, Math.max(250, ctx.deadline - Date.now()));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  ctx.stats.requests++;
  try {
    const res = await ctx.fetchImpl(url, { ...init, signal: controller.signal });
    if (!res || !res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Run async fn over items with bounded concurrency. */
async function pool(items, size, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(workers);
}

// ── Node shape (AniList-style, what buildWatchOrder consumes) ──────
// { id, idMal, isMAL, kitsuId, title:{english,romaji},
//   coverImage:{large}, bannerImage, format, type:'ANIME', status,
//   episodes, seasonYear, startDate:{year,month,day} }
// id is the AniList id, or the MAL id with isMAL:true. A node with
// neither is dropped at the end (its card could not link anywhere).

function kitsuNode(inc) {
  const a = inc?.attributes || {};
  const startDate = parseDate(a.startDate);
  const status = { current: 'RELEASING', finished: 'FINISHED', tba: 'NOT_YET_RELEASED', unreleased: 'NOT_YET_RELEASED', upcoming: 'NOT_YET_RELEASED' }[a.status] || null;
  return {
    id: null, idMal: null, isMAL: false, kitsuId: validId(inc?.id),
    title: {
      english: a.titles?.en || a.titles?.en_us || a.canonicalTitle || null,
      romaji: a.titles?.en_jp || a.canonicalTitle || null,
    },
    coverImage: { large: a.posterImage?.large || a.posterImage?.medium || a.posterImage?.original || null },
    bannerImage: a.coverImage?.large || a.coverImage?.original || null,
    format: normalizeFormat(a.subtype),
    type: 'ANIME',
    status,
    episodes: a.episodeCount ?? null,
    seasonYear: startDate?.year ?? null,
    startDate,
  };
}

function anilistNode(m) {
  if (!m || validId(m.id) == null) return null;
  return {
    id: validId(m.id), idMal: validId(m.idMal), isMAL: false, kitsuId: null,
    title: { english: m.title?.english || null, romaji: m.title?.romaji || null },
    coverImage: { large: m.coverImage?.large || null },
    bannerImage: m.bannerImage || null,
    format: normalizeFormat(m.format),
    type: 'ANIME',
    status: m.status || null,
    episodes: m.episodes ?? null,
    seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
    startDate: m.startDate?.year ? m.startDate : null,
  };
}

/** Merge richer fields of `src` into `dst` (same entry). */
function mergeNode(dst, src) {
  if (!src) return dst;
  if (dst.id == null && src.id != null) { dst.id = src.id; dst.isMAL = !!src.isMAL; }
  if (dst.isMAL && src.id != null && !src.isMAL) { dst.id = src.id; dst.isMAL = false; }
  if (dst.idMal == null && src.idMal != null) dst.idMal = src.idMal;
  if (dst.kitsuId == null && src.kitsuId != null) dst.kitsuId = src.kitsuId;
  if (!dst.title?.english && src.title?.english) dst.title = { ...dst.title, english: src.title.english };
  if (!dst.title?.romaji && src.title?.romaji) dst.title = { ...dst.title, romaji: src.title.romaji };
  if (!dst.coverImage?.large && src.coverImage?.large) dst.coverImage = src.coverImage;
  if (!dst.bannerImage && src.bannerImage) dst.bannerImage = src.bannerImage;
  if (!dst.format && src.format) dst.format = src.format;
  if (!dst.status && src.status) dst.status = src.status;
  if (dst.episodes == null && src.episodes != null) dst.episodes = src.episodes;
  if (!dst.seasonYear && src.seasonYear) dst.seasonYear = src.seasonYear;
  if (!dst.startDate?.year && src.startDate?.year) dst.startDate = src.startDate;
  return dst;
}

/**
 * Edge collector: dedupes by relation + entry identity across
 * sources (AniList id, MAL id, or Kitsu id while unresolved), so a
 * Kitsu copy and an AniList copy of one entry become one card.
 */
class Collector {
  constructor() {
    this.nodes = new Map(); // identity key -> node
    this.edges = new Map(); // relation|identity -> {relationType, node}
  }
  identity(node) {
    if (node.id != null && !node.isMAL) return `al:${node.id}`;
    if (node.idMal != null) return `mal:${node.idMal}`;
    if (node.id != null) return `mal:${node.id}`;
    if (node.kitsuId != null) return `kitsu:${node.kitsuId}`;
    return null;
  }
  /** Register/merge a node; returns the canonical stored node. */
  addNode(node) {
    if (!node) return null;
    // Find an existing copy under any of its identities.
    const keys = [
      node.id != null && !node.isMAL ? `al:${node.id}` : null,
      node.idMal != null ? `mal:${node.idMal}` : null,
      node.id != null && node.isMAL ? `mal:${node.id}` : null,
      node.kitsuId != null ? `kitsu:${node.kitsuId}` : null,
    ].filter(Boolean);
    let stored = null;
    for (const k of keys) if (this.nodes.has(k)) { stored = this.nodes.get(k); break; }
    if (!stored) {
      if (this.nodes.size >= MAX_NODES + 1) return null; // +1: the start entry
      stored = { ...node };
    } else {
      mergeNode(stored, node);
    }
    for (const k of keys) this.nodes.set(k, stored);
    const self = this.identity(stored);
    if (self) this.nodes.set(self, stored);
    return stored;
  }
  addEdge(relationType, node) {
    if (!RELATIONS.has(relationType) || !node) return null;
    if (node.format && !FORMATS.has(node.format)) return null;
    const stored = this.addNode(node);
    if (!stored) return null;
    const key = `${relationType}|${this.identity(stored)}`;
    if (!this.edges.has(key)) this.edges.set(key, { relationType, node: stored });
    return stored;
  }
  get size() { return new Set(this.nodes.values()).size; }
  /** Final edge list: linkable nodes only, start entry excluded. */
  finalize(startKeys) {
    const out = [];
    const seen = new Set();
    for (const e of this.edges.values()) {
      const n = e.node;
      if (n.id == null) continue; // never resolved to AniList/MAL: unlinkable
      const key = `${e.relationType}|${n.isMAL ? 'mal' : 'al'}:${n.id}`;
      if (seen.has(key)) continue;
      const selfKeys = [
        !n.isMAL ? `al:${n.id}` : null,
        n.idMal != null ? `mal:${n.idMal}` : null,
        n.isMAL ? `mal:${n.id}` : null,
        n.kitsuId != null ? `kitsu:${n.kitsuId}` : null,
      ].filter(Boolean);
      if (selfKeys.some((k) => startKeys.has(k))) continue;
      seen.add(key);
      out.push({ relationType: e.relationType, node: publicNode(n) });
    }
    return out;
  }
}

function publicNode(n) {
  return {
    id: n.id, idMal: n.idMal ?? null, isMAL: !!n.isMAL, kitsuId: n.kitsuId ?? null,
    title: { english: n.title?.english || null, romaji: n.title?.romaji || null },
    coverImage: { large: n.coverImage?.large || null },
    bannerImage: n.bannerImage || null,
    format: n.format || 'TV', type: 'ANIME', status: n.status || null,
    episodes: n.episodes ?? null, seasonYear: n.seasonYear ?? null,
    startDate: n.startDate?.year ? n.startDate : null,
  };
}

// ── D1 catalog (env.DB) ─────────────────────────────────────────────

const D1_COLUMNS = 'provider_anilist, provider_mal, provider_kitsu, title_english, title_romaji, format, season_year, episode_count, image, banner_image';

async function d1Query(env, sql, binds) {
  const db = env?.DB;
  if (!db || typeof db.prepare !== 'function') return null;
  try {
    const stmt = db.prepare(sql).bind(...binds);
    const res = await stmt.all();
    return res?.results || [];
  } catch {
    return null;
  }
}

function rowNode(row) {
  const al = validId(row.provider_anilist);
  const mal = validId(row.provider_mal);
  return {
    id: al ?? mal, idMal: mal, isMAL: al == null && mal != null,
    kitsuId: validId(row.provider_kitsu),
    title: { english: row.title_english || null, romaji: row.title_romaji || null },
    coverImage: { large: row.image || null },
    bannerImage: row.banner_image || null,
    format: normalizeFormat(row.format),
    type: 'ANIME', status: null,
    episodes: row.episode_count ?? null,
    seasonYear: row.season_year ?? null,
    startDate: row.season_year ? { year: row.season_year, month: null, day: null } : null,
  };
}

/** Resolve the start entry's provider ids from D1 (one query). */
async function resolveStartFromD1(env, ids) {
  // ID lookups only (indexed). Title lookup is a separate fallback
  // run only when every ID misses — OR-ing LOWER(title) with IDs
  // forced a full scan of anime (~37k rows-read/request).
  const clauses = [];
  const binds = [];
  if (ids.anilist) { clauses.push('provider_anilist = ?'); binds.push(String(ids.anilist)); }
  if (ids.mal) { clauses.push('provider_mal = ?'); binds.push(String(ids.mal)); }
  if (ids.kitsu) { clauses.push('provider_kitsu = ?'); binds.push(String(ids.kitsu)); }
  if (clauses.length) {
    const rows = await d1Query(env, `SELECT ${D1_COLUMNS} FROM anime WHERE ${clauses.join(' OR ')} LIMIT 1`, binds);
    if (rows?.[0]) return rowNode(rows[0]);
  }
  if (ids.title) {
    const rows = await d1Query(env,
      `SELECT ${D1_COLUMNS} FROM anime WHERE LOWER(title_english) = LOWER(?) OR LOWER(title_romaji) = LOWER(?) LIMIT 1`,
      [ids.title, ids.title]);
    if (rows?.[0]) return rowNode(rows[0]);
  }
  return null;
}

// D1 watch_order_cache: seeded edges for no-Kitsu titles + durable
// cache (100k writes/day) so KV write cap is never threatened.
async function readD1Cache(env, cacheKey) {
  const rows = await d1Query(env,
    'SELECT edges_json, complete, source, updated_at FROM watch_order_cache WHERE cache_key = ? LIMIT 1', [cacheKey]);
  const r = rows?.[0];
  if (!r) return null;
  try {
    const edges = JSON.parse(r.edges_json);
    if (!Array.isArray(edges)) return null;
    const ageMs = Date.now() - Date.parse(r.updated_at || 0);
    const ttlMs = watchOrderTtl({ complete: !!r.complete, edges }) * 1000;
    if (!(ageMs >= 0 && ageMs < ttlMs)) return null;
    return { success: true, edges, complete: !!r.complete, source: r.source || 'd1-cache', cached: true };
  } catch { return null; }
}
async function writeD1Cache(env, cacheKey, ids, body) {
  const db = env?.DB;
  if (!db?.prepare) return false;
  try {
    await db.prepare(`INSERT INTO watch_order_cache (cache_key, anilist_id, mal_id, edges_json, complete, source, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET edges_json=excluded.edges_json,
      complete=excluded.complete, source=excluded.source, updated_at=excluded.updated_at`)
      .bind(cacheKey, ids.anilist ?? null, ids.mal ?? null, JSON.stringify(body.edges),
        body.complete ? 1 : 0, body.source, new Date().toISOString()).run();
    return true;
  } catch { return false; /* fail-soft: caller falls back to KV */ }
}

/** Enrich collected nodes from D1 by any provider id (chunked IN). */
async function enrichFromD1(env, collector) {
  const nodes = [...new Set(collector.nodes.values())];
  const byColumn = { provider_anilist: [], provider_mal: [], provider_kitsu: [] };
  for (const n of nodes) {
    if (n.id != null && !n.isMAL) byColumn.provider_anilist.push(String(n.id));
    if (n.idMal != null) byColumn.provider_mal.push(String(n.idMal));
    else if (n.id != null && n.isMAL) byColumn.provider_mal.push(String(n.id));
    if (n.kitsuId != null) byColumn.provider_kitsu.push(String(n.kitsuId));
  }
  for (const [column, values] of Object.entries(byColumn)) {
    const uniq = [...new Set(values)];
    for (let i = 0; i < uniq.length; i += 50) {
      const chunk = uniq.slice(i, i + 50);
      const rows = await d1Query(
        env,
        `SELECT ${D1_COLUMNS} FROM anime WHERE ${column} IN (${chunk.map(() => '?').join(',')})`,
        chunk,
      );
      for (const row of rows || []) collector.addNode(rowNode(row));
    }
  }
}

// ── ani.zip id resolution ───────────────────────────────────────────

async function anizipResolve(ctx, param, id) {
  const data = await fetchJson(ctx, `${ANIZIP_API}?${param}=${id}`, { timeout: TIMEOUTS.anizip });
  const m = data?.mappings;
  if (!m) return null;
  return { anilist: validId(m.anilist_id), mal: validId(m.mal_id || m.myanimelist_id), kitsu: validId(m.kitsu_id) };
}

/** Fill missing provider ids on the start entry via ani.zip. */
async function resolveStartIds(ctx, ids) {
  if (ids.anilist && ids.mal && ids.kitsu) return ids;
  const param = ids.anilist ? 'anilist_id' : ids.mal ? 'mal_id' : 'kitsu_id';
  const value = ids.anilist || ids.mal || ids.kitsu;
  const got = await anizipResolve(ctx, param, value);
  if (got) {
    ids.anilist = ids.anilist || got.anilist;
    ids.mal = ids.mal || got.mal;
    ids.kitsu = ids.kitsu || got.kitsu;
  }
  return ids;
}

/** Kitsu id via Kitsu's own MAL mapping (ani.zip alternative). */
async function kitsuIdFromMal(ctx, malId) {
  const url = `${KITSU_API}/mappings?filter%5BexternalSite%5D=myanimelist%2Fanime&filter%5BexternalId%5D=${malId}`;
  const data = await fetchJson(ctx, url, {
    timeout: TIMEOUTS.kitsu,
    headers: { Accept: 'application/vnd.api+json' },
  });
  const item = data?.data?.[0]?.relationships?.item?.data;
  return item?.type === 'anime' ? validId(item.id) : null;
}

// ── Source 1: AniList GraphQL BFS ───────────────────────────────────

const MEDIA_FIELDS = 'id idMal title { romaji english } coverImage { large } bannerImage format type status episodes seasonYear startDate { year month day }';
const BATCH_QUERY = `query ($ids: [Int], $perPage: Int) { Page(perPage: $perPage) { media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} relations { edges { relationType(version: 2) node { ${MEDIA_FIELDS} } } } } } }`;
const RESOLVE_QUERY = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${MEDIA_FIELDS} relations { edges { relationType(version: 2) node { ${MEDIA_FIELDS} } } } } }`;

async function anilistBfs(ctx, ids, collector) {
  let startId = ids.anilist;
  const seen = new Set();
  const queue = [];
  const enqueue = (id) => {
    const n = validId(id);
    if (n && !seen.has(n) && seen.size < MAX_NODES) { seen.add(n); queue.push(n); }
  };
  const absorb = (media) => {
    for (const e of media?.relations?.edges || []) {
      if (e?.node?.type && e.node.type !== 'ANIME') continue;
      const stored = collector.addEdge(e?.relationType, anilistNode(e?.node));
      if (stored) enqueue(stored.id);
    }
  };
  let requests = 0;
  let failures = 0;
  let fetchedStart = false;

  if (!startId && ids.mal) {
    requests++;
    const data = await fetchJson(ctx, ANILIST_GQL, {
      timeout: TIMEOUTS.anilist, method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: RESOLVE_QUERY, variables: { idMal: ids.mal } }),
    });
    const media = data?.data?.Media;
    if (media?.id) {
      startId = validId(media.id);
      ids.anilist = ids.anilist || startId;
      collector.addNode(anilistNode(media));
      absorb(media);
      fetchedStart = true;
      seen.add(startId);
    } else failures++;
  }
  if (!startId) return { complete: false, fetchedStart: false };
  enqueue(startId);

  while (queue.length && requests < ANILIST_MAX_REQUESTS) {
    const batch = queue.splice(0, ANILIST_BATCH);
    requests++;
    const data = await fetchJson(ctx, ANILIST_GQL, {
      timeout: TIMEOUTS.anilist, method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: BATCH_QUERY, variables: { ids: batch, perPage: batch.length } }),
    });
    const media = data?.data?.Page?.media;
    if (!Array.isArray(media)) { failures++; break; } // 403/429/down: hand over to Kitsu
    for (const m of media) {
      if (validId(m?.id) === startId) fetchedStart = true;
      collector.addNode(anilistNode(m));
      absorb(m);
    }
  }
  const truncated = queue.length > 0;
  return { complete: fetchedStart && failures === 0 && !truncated, fetchedStart };
}

// ── Source 2: Kitsu media-relationships BFS ─────────────────────────

async function kitsuRelationsPage(ctx, url) {
  return fetchJson(ctx, url, {
    timeout: TIMEOUTS.kitsu,
    headers: { Accept: 'application/vnd.api+json' },
  });
}

/**
 * BFS from the start Kitsu id. Returns {complete, expanded} —
 * complete means every queued node was fetched without failure and
 * the node cap was not hit.
 */
async function kitsuBfs(ctx, startKitsuId, collector) {
  const expanded = new Set();
  const queued = new Set([startKitsuId]);
  let queue = [{ kitsuId: startKitsuId, expand: true }];
  const deferredLeaves = [];
  let failures = 0;
  let truncated = false;

  const expandNode = async (kitsuId) => {
    let url = `${KITSU_API}/anime/${kitsuId}/media-relationships?include=destination&page%5Blimit%5D=${KITSU_PAGE_LIMIT}`;
    let pages = 0;
    let gotAny = false;
    while (url && pages < KITSU_MAX_PAGES_PER_NODE) {
      pages++;
      const data = await kitsuRelationsPage(ctx, url);
      if (!data || !Array.isArray(data.data)) { failures++; return gotAny; }
      gotAny = true;
      const included = new Map((data.included || []).map((i) => [`${i.type}:${i.id}`, i]));
      for (const rel of data.data) {
        const role = rel?.attributes?.role;
        const relationType = KITSU_ROLE_MAP[role];
        if (!relationType) continue; // adaptation/character/other/…
        const dest = rel?.relationships?.destination?.data;
        if (!dest || dest.type !== 'anime') continue;
        const inc = included.get(`anime:${dest.id}`);
        const node = inc ? kitsuNode(inc) : { ...kitsuNode({ id: dest.id, attributes: {} }) };
        const stored = collector.addEdge(relationType, node);
        if (!stored || stored.kitsuId == null) continue;
        if (queued.has(stored.kitsuId)) continue;
        if (collector.size > MAX_NODES) { truncated = true; continue; }
        queued.add(stored.kitsuId);
        const item = { kitsuId: stored.kitsuId, expand: EXPAND_SUBTYPES.has(stored.format ?? null) };
        if (item.expand) queue.push(item);
        else deferredLeaves.push(item);
      }
      const next = data.links?.next;
      url = typeof next === 'string' && next.startsWith('https://kitsu.io/') ? next : null;
      if (url && pages >= KITSU_MAX_PAGES_PER_NODE) truncated = true;
    }
    return gotAny;
  };

  // Phase 1: start + TV/ONA chain nodes, bounded concurrency.
  while (queue.length) {
    const batch = queue;
    queue = [];
    await pool(batch, KITSU_CONCURRENCY, async (item) => {
      if (expanded.has(item.kitsuId)) return;
      expanded.add(item.kitsuId);
      await expandNode(item.kitsuId);
    });
  }
  // Phase 2: small franchises expand leaves too (cheap, most complete).
  if (collector.size <= 16 && deferredLeaves.length) {
    await pool(deferredLeaves, KITSU_CONCURRENCY, async (item) => {
      if (expanded.has(item.kitsuId)) return;
      expanded.add(item.kitsuId);
      await expandNode(item.kitsuId);
    });
    // Anything newly queued by leaf expansion.
    while (queue.length) {
      const batch = queue;
      queue = [];
      await pool(batch, KITSU_CONCURRENCY, async (item) => {
        if (expanded.has(item.kitsuId)) return;
        expanded.add(item.kitsuId);
        await expandNode(item.kitsuId);
      });
    }
  }
  return { complete: failures === 0 && !truncated, expanded: expanded.size };
}

// ── Source 3: Jikan relations (1 level, last resort) ────────────────

const JIKAN_RELATION_MAP = {
  sequel: 'SEQUEL', prequel: 'PREQUEL', 'side story': 'SIDE_STORY',
  'parent story': 'PARENT', 'spin-off': 'SPIN_OFF',
  'alternative version': 'ALTERNATIVE', 'alternative setting': 'ALTERNATIVE',
  summary: 'SUMMARY', 'full story': 'COMPILATION',
};

async function jikanEdges(ctx, malId, collector) {
  const data = await fetchJson(ctx, `${JIKAN_API}/anime/${malId}/full`, { timeout: TIMEOUTS.jikan });
  const relations = data?.data?.relations;
  if (!Array.isArray(relations)) return 0;
  let added = 0;
  for (const r of relations) {
    const relationType = JIKAN_RELATION_MAP[String(r?.relation || '').toLowerCase()];
    if (!relationType) continue;
    for (const e of r.entry || []) {
      if (e?.type !== 'anime' || validId(e.mal_id) == null) continue;
      const stored = collector.addEdge(relationType, {
        id: validId(e.mal_id), idMal: validId(e.mal_id), isMAL: true, kitsuId: null,
        title: { english: e.name || null, romaji: e.name || null },
        coverImage: { large: e.images?.jpg?.image_url || e.images?.jpg?.large_image_url || null },
        bannerImage: null, format: 'TV', type: 'ANIME', status: null,
        episodes: null, seasonYear: null, startDate: null,
      });
      if (stored) added++;
    }
  }
  return added;
}

// ── Handler ─────────────────────────────────────────────────────────

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
}

const EMPTY = { success: true, edges: [], complete: false, source: 'none' };

export async function handleWatchOrder({ request, env, fetchImpl } = {}) {
  try {
    const url = new URL(request.url);
    const ids = {
      anilist: validId(url.searchParams.get('anilist_id')),
      mal: validId(url.searchParams.get('mal_id')),
      kitsu: validId(url.searchParams.get('kitsu_id')),
      title: (url.searchParams.get('title') || '').slice(0, 160) || null,
    };
    if (!ids.anilist && !ids.mal && !ids.kitsu && !ids.title) return json({ ...EMPTY });

    const kv = env?.ANIKO_CACHE && typeof env.ANIKO_CACHE.get === 'function' ? env.ANIKO_CACHE : null;
    const cacheKey = WATCH_ORDER_KV_PREFIX
      + (ids.anilist ? `al:${ids.anilist}` : ids.mal ? `mal:${ids.mal}` : ids.kitsu ? `kitsu:${ids.kitsu}` : `title:${ids.title.toLowerCase()}`);
    if (kv) {
      try {
        const raw = await kv.get(cacheKey);
        if (raw) {
          const hit = JSON.parse(raw);
          if (hit && Array.isArray(hit.edges)) {
            // Legacy KV bodies were written with a 30d expiration and no
            // timestamp; a finished chain must not be served past 24h,
            // so legacy/stale finished hits fall through to D1/BFS.
            const ttlMs = watchOrderTtl({ complete: !!hit.complete, edges: hit.edges }) * 1000;
            const ageMs = hit.cachedAt ? Date.now() - hit.cachedAt : Infinity;
            if (ageMs <= ttlMs) {
              const { cachedAt, ...rest } = hit;
              return json({ ...rest, cached: true });
            }
          }
        }
      } catch { /* cache is an optimization, never a failure */ }
    }

    const d1Hit = await readD1Cache(env, cacheKey);
    if (d1Hit) return json(d1Hit);

    const ctx = {
      fetchImpl: fetchImpl || ((...args) => fetch(...args)),
      deadline: Date.now() + DEADLINE_MS,
      stats: { requests: 0 },
    };
    const collector = new Collector();

    // Resolve the start entry: D1 first (free, same account), then
    // ani.zip for whatever provider ids are still missing.
    // Entry-shape repair: catalog/search cards sometimes carry a MAL
    // (or Kitsu) id in the route without ?mal=true, so the frontend
    // sends it as anilist_id (AoT S2 25777, S3 38524, Seven Deadly
    // Sins 23755 live repro: anilist_id -> 0 edges, mal_id -> full
    // chain). Probe D1 per column; if the number only exists under a
    // different provider column, reinterpret it as that provider.
    const single = [ids.anilist, ids.mal, ids.kitsu].filter(Boolean);
    if (single.length === 1) {
      const num = String(single[0]);
      const cols = [['provider_anilist','anilist'],['provider_mal','mal'],['provider_kitsu','kitsu']];
      const hits = [];
      for (const [col, key] of cols) {
        const rows = await d1Query(env, `SELECT ${D1_COLUMNS} FROM anime WHERE ${col} = ? LIMIT 1`, [num]);
        if (rows?.[0]) hits.push([key, rows[0]]);
      }
      const claimed = ids.anilist ? 'anilist' : ids.mal ? 'mal' : 'kitsu';
      if (hits.length && !hits.some(([k]) => k === claimed)) {
        const [key] = hits[0];
        ids.anilist = ids.mal = ids.kitsu = null;
        ids[key] = single[0];
      }
    }
    const d1Start = await resolveStartFromD1(env, ids);
    if (d1Start) {
      collector.addNode(d1Start);
      if (d1Start.id != null && !d1Start.isMAL) ids.anilist = ids.anilist || d1Start.id;
      ids.mal = ids.mal || d1Start.idMal;
      ids.kitsu = ids.kitsu || d1Start.kitsuId;
    }
    await resolveStartIds(ctx, ids);
    if (!ids.kitsu && ids.mal) ids.kitsu = await kitsuIdFromMal(ctx, ids.mal);

    const startKeys = new Set([
      ids.anilist && `al:${ids.anilist}`,
      ids.mal && `mal:${ids.mal}`,
      ids.kitsu && `kitsu:${ids.kitsu}`,
    ].filter(Boolean));
    collector.addNode({
      id: ids.anilist ?? ids.mal, idMal: ids.mal, isMAL: ids.anilist == null && ids.mal != null,
      kitsuId: ids.kitsu, title: { english: null, romaji: null },
      coverImage: { large: null }, bannerImage: null, format: null,
      type: 'ANIME', status: null, episodes: null, seasonYear: null, startDate: null,
    });

    // 1) AniList BFS. 2) Kitsu BFS when AniList did not complete.
    // 3) Jikan 1-level only when nothing else produced an edge.
    const sources = [];
    let complete = false;
    if (ids.anilist || ids.mal) {
      const r = await anilistBfs(ctx, ids, collector);
      if (r.fetchedStart) sources.push('anilist');
      complete = r.complete;
      if (ids.anilist) startKeys.add(`al:${ids.anilist}`);
    }
    if (!complete && ids.kitsu) {
      const before = collector.edges.size;
      const r = await kitsuBfs(ctx, ids.kitsu, collector);
      if (collector.edges.size > before || r.complete) sources.push('kitsu');
      complete = complete || r.complete;
    }
    if (collector.edges.size === 0 && single.length === 1 && !ids.mal) {
      // D1 had no row (or no D1): try the same number as MAL id —
      // Kitsu mapping + Jikan can still produce the chain.
      const altMal = single[0];
      const altKitsu = await kitsuIdFromMal(ctx, altMal);
      if (altKitsu && altKitsu !== ids.kitsu) {
        const r = await kitsuBfs(ctx, altKitsu, collector);
        if (collector.edges.size > 0) { sources.push('kitsu'); complete = complete || r.complete; startKeys.add(`mal:${altMal}`); startKeys.add(`kitsu:${altKitsu}`); }
      }
      if (collector.edges.size === 0) {
        const added = await jikanEdges(ctx, altMal, collector);
        if (added > 0) { sources.push('jikan'); startKeys.add(`mal:${altMal}`); }
      }
    }
    if (collector.edges.size === 0 && ids.mal) {
      const added = await jikanEdges(ctx, ids.mal, collector);
      if (added > 0) sources.push('jikan');
      complete = false; // 1-level only; retry fuller sources later
    }

    // Enrich: D1 by provider ids, then ani.zip for Kitsu nodes that
    // still have no linkable AniList/MAL id (capped + parallel).
    await enrichFromD1(env, collector);
    const unresolved = [...new Set(collector.nodes.values())]
      .filter((n) => n.id == null && n.kitsuId != null && !startKeys.has(`kitsu:${n.kitsuId}`))
      .slice(0, ANIZIP_MAX_RESOLVE);
    if (unresolved.length) {
      await pool(unresolved, ANIZIP_CONCURRENCY, async (node) => {
        const got = await anizipResolve(ctx, 'kitsu_id', node.kitsuId);
        if (got && (got.anilist || got.mal)) {
          collector.addNode({
            id: got.anilist ?? got.mal, idMal: got.mal,
            isMAL: got.anilist == null, kitsuId: node.kitsuId,
            title: { english: null, romaji: null }, coverImage: { large: null },
            bannerImage: null, format: null, type: 'ANIME', status: null,
            episodes: null, seasonYear: null, startDate: null,
          });
        }
      });
      // Second D1 pass fills titles/posters for newly resolved ids.
      await enrichFromD1(env, collector);
    }

    const edges = collector.finalize(startKeys);
    // A "complete" BFS whose edges all failed to resolve to linkable
    // ids is not trustworthy as complete. A genuinely relation-less
    // entry (collector empty, BFS complete) is complete — cached 1h
    // so a newly announced sequel still appears soon.
    const genuineSingle = edges.length === 0 && collector.edges.size === 0 && complete;
    if (edges.length === 0 && !genuineSingle) complete = false;
    const body = {
      success: true,
      edges,
      complete,
      source: sources.length ? sources.join('+') : 'none',
    };
    // D1 is the durable cache (100k row-writes/day); KV writes are the
    // scarce shared budget (1,000/day, also home/schedule), so KV is
    // only a fallback when the D1 write did not land. Existing KV keys
    // are still read above and expire naturally.
    if (edges.length > 0 || genuineSingle) {
      const d1Written = await writeD1Cache(env, cacheKey, ids, body);
      if (!d1Written && kv) {
        try {
          await kv.put(cacheKey, JSON.stringify({ ...body, cachedAt: Date.now() }), {
            expirationTtl: watchOrderTtl({ complete, edges }),
          });
        } catch { /* fail-soft */ }
      }
    }
    return json(body);
  } catch {
    return json({ ...EMPTY });
  }
}

export async function onRequestGet(context) {
  return handleWatchOrder(context);
}

// Client-seed: browser AniList BFS (residential IP passes where CF
// egress 403s) posts edges for no-Kitsu titles into D1 cache.
// Validated + capped; only complete non-empty edge sets accepted.
export async function onRequestPost({ request, env } = {}) {
  try {
    const body = await request.json().catch(() => null);
    const anilist = validId(body?.anilist_id);
    const mal = validId(body?.mal_id);
    if ((!anilist && !mal) || !Array.isArray(body?.edges) || !body.edges.length || body.edges.length > MAX_NODES) {
      return json({ success: false }, 400);
    }
    const edges = [];
    for (const e of body.edges) {
      if (!RELATIONS.has(e?.relationType) || validId(e?.node?.id) == null) continue;
      if (e.node.format && !FORMATS.has(normalizeFormat(e.node.format))) continue;
      edges.push({ relationType: e.relationType, node: publicNode({
        id: validId(e.node.id), idMal: validId(e.node.idMal), isMAL: !!e.node.isMAL,
        kitsuId: validId(e.node.kitsuId),
        title: { english: String(e.node.title?.english || '').slice(0,200) || null,
                 romaji: String(e.node.title?.romaji || '').slice(0,200) || null },
        coverImage: { large: /^https:\/\//.test(e.node.coverImage?.large || '') ? e.node.coverImage.large : null },
        bannerImage: /^https:\/\//.test(e.node.bannerImage || '') ? e.node.bannerImage : null,
        format: normalizeFormat(e.node.format), status: e.node.status || null,
        episodes: validId(e.node.episodes), seasonYear: validId(e.node.seasonYear),
        startDate: e.node.startDate?.year ? e.node.startDate : null,
      }) });
    }
    if (!edges.length) return json({ success: false }, 400);
    const cacheKey = WATCH_ORDER_KV_PREFIX + (anilist ? `al:${anilist}` : `mal:${mal}`);
    await writeD1Cache(env, cacheKey, { anilist, mal },
      { edges, complete: !!body.complete, source: 'client-seed' });
    return json({ success: true, seeded: edges.length });
  } catch { return json({ success: false }, 400); }
}
