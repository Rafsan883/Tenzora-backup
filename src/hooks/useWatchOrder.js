import { useEffect, useMemo, useState } from "react";
import {
  buildWatchOrder, dedupeEdges, edgesFromAnime, isWatchOrderEdge,
  nodeKey, normalizeRelationType,
} from "../utils/watchOrder.js";

// Deeper franchise fetch: BFS over AniList relations so opening any
// entry (middle season, movie, part 2) still yields the full A-to-Z
// chain, for every franchise size.
//
// Why the old version hid the strip on huge franchises (One Piece /
// Dragon Ball / Attack on Titan): it seeded the frontier with ALL
// flattened seed relations and fetched up to 50 media — each with its
// full nested relations — in ONE GraphQL query. That query is the one
// most likely to hit AniList complexity/rate limits; the throw was
// caught by the hook, which kept only the instant chain, and when the
// metadata winner had no relations (Kitsu) or no AniList id (MAL
// entry) the instant chain was empty, so nothing showed. Frontier ids
// beyond 50 were also silently dropped (already marked seen), and
// whatever came back — even empty/truncated — was cached for 7 days
// and returned without merging fresh seed edges.
//
// This version:
// - BFS queue (no dropped ids), small sequential batches (12/query),
//   batch split in half on HTTP 400 (complexity), retry with backoff
//   on 429/5xx/network honouring Retry-After.
// - Progressive: onProgress fires after every batch with the
//   best-so-far edges; a failed batch never discards collected edges.
// - Cache v4 (v3 entries may be poisoned by the pre-server era): complete non-trivial chains 7 days; partial/empty at
//   most 1 hour; incomplete-with-nothing is never cached. Cached
//   edges are always merged with fresh seed edges, and seed entries
//   missing from a complete cache trigger a refresh.
// - MAL entries (no anilistId) resolve via AniList Media(idMal:).
// - If AniList yields nothing and a MAL id is known, one Jikan
//   /anime/{id}/full request supplies 1-level relations (the adapter
//   already uses Jikan; no BFS over Jikan — quota).
// Server-first (2026-12-28): GET /api/watch-order (Pages Function)
// does the BFS at the edge — AniList 403s many viewer IPs and Jikan
// times out from the browser, which hid the strip live. The browser
// BFS below is now only a fallback when the server returns nothing.
// Quota: ceil(franchiseNodes/12) AniList requests per uncached
// franchise (One Piece-scale ~90 nodes ≈ 8, Dragon Ball ≈ 5,
// AoT ≈ 3, small ≈ 1), then cached 7 days per entry id.
const ANILIST_GQL = "https://graphql.anilist.co";
const JIKAN_API = "https://api.jikan.moe/v4";
const ANIZIP_API = "https://api.ani.zip/mappings";
export const WATCH_ORDER_CACHE_PREFIX = "tenzora_watch_order_v4_";
const CACHE_TTL_COMPLETE = 7 * 24 * 60 * 60 * 1000;
const CACHE_TTL_PARTIAL = 60 * 60 * 1000;
export const BFS_BATCH_SIZE = 12;
export const BFS_MAX_NODES = 300;
export const BFS_MAX_REQUESTS = 48;
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT = 30 * 1000;

const MEDIA_FIELDS = `
  id idMal title { romaji english native }
  coverImage { large } bannerImage
  format type status episodes seasonYear
  startDate { year month day }`;
const RELATIONS_FIELD = `
  relations {
    edges {
      relationType(version: 2)
      node { ${MEDIA_FIELDS} }
    }
  }`;
const BATCH_QUERY = `
query ($ids: [Int], $perPage: Int) {
  Page(perPage: $perPage) {
    media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} ${RELATIONS_FIELD} }
  }
}`;
// Small batches (chain tails, leaf entries) fetch relations 2 hops deep
// — the same shape as the adapter's single-media detail query — so a
// linear franchise does not cost one request per entry. Falls back to
// the flat query on HTTP 400.
const NESTED_BATCH_QUERY = `
query ($ids: [Int], $perPage: Int) {
  Page(perPage: $perPage) {
    media(id_in: $ids, type: ANIME) {
      ${MEDIA_FIELDS}
      relations {
        edges {
          relationType(version: 2)
          node { ${MEDIA_FIELDS} ${RELATIONS_FIELD} }
        }
      }
    }
  }
}`;
const NESTED_MAX_BATCH = 3;
const RESOLVE_QUERY = `
query ($idMal: Int) {
  Media(idMal: $idMal, type: ANIME) { ${MEDIA_FIELDS} ${RELATIONS_FIELD} }
}`;

function storage() {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}

function readCache(key) {
  try {
    const raw = storage()?.getItem(WATCH_ORDER_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.edges)) return null;
    const ttl = parsed.complete && parsed.edges.length ? CACHE_TTL_COMPLETE : CACHE_TTL_PARTIAL;
    if (Date.now() - parsed.at > ttl) return null;
    return parsed;
  } catch { return null; }
}

function writeCache(key, edges, complete) {
  try {
    storage()?.setItem(
      WATCH_ORDER_CACHE_PREFIX + key,
      JSON.stringify({ at: Date.now(), complete: !!complete, edges })
    );
  } catch { /* quota */ }
}

function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new Error("aborted")); return; }
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason || new Error("aborted")); };
    const cleanup = () => signal?.removeEventListener?.("abort", onAbort);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

function retryAfterMs(res) {
  try {
    const v = res?.headers?.get?.("retry-after");
    if (!v) return null;
    const secs = Number(v);
    if (Number.isFinite(secs)) return Math.min(secs * 1000, MAX_RETRY_WAIT);
    const when = Date.parse(v);
    if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), MAX_RETRY_WAIT);
  } catch { /* ignore */ }
  return null;
}

function isAbort(err, signal) {
  return signal?.aborted || err?.name === "AbortError";
}

/**
 * One AniList GraphQL request with retry/backoff. Throws an error with
 * `.status` for non-retryable HTTP failures (400 lets the caller split
 * the batch), and rethrows aborts immediately.
 */
async function fetchAniList(query, variables, ctx) {
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (ctx.signal?.aborted) throw ctx.signal.reason || new Error("aborted");
    if (ctx.stats.requests >= ctx.maxRequests) {
      const err = new Error("AniList request budget reached");
      err.status = 0;
      throw err;
    }
    ctx.stats.requests++;
    let res;
    try {
      res = await ctx.fetchImpl(ANILIST_GQL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables }),
        signal: ctx.signal,
      });
    } catch (err) {
      if (isAbort(err, ctx.signal)) throw err;
      lastErr = err; // network failure: retryable
      if (attempt < MAX_RETRIES) await ctx.sleep(backoff(attempt, ctx), ctx.signal);
      continue;
    }
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.data) return json.data;
      const err = new Error(json?.errors?.[0]?.message || "AniList empty response");
      err.status = 400;
      throw err;
    }
    const err = new Error(`AniList ${res.status}`);
    err.status = res.status;
    lastErr = err;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt === MAX_RETRIES) throw err;
    await ctx.sleep(retryAfterMs(res) ?? backoff(attempt, ctx), ctx.signal);
  }
  throw lastErr || new Error("AniList request failed");
}

function backoff(attempt, ctx) {
  return 700 * 2 ** attempt + Math.floor(ctx.random() * 300);
}

/** Fetch one batch; on HTTP 400 (complexity) split in half recursively. */
async function fetchBatch(ids, ctx, nested = ids.length <= NESTED_MAX_BATCH) {
  try {
    const data = await fetchAniList(
      nested ? NESTED_BATCH_QUERY : BATCH_QUERY,
      { ids, perPage: ids.length }, ctx
    );
    const media = data?.Page?.media || [];
    const extraEdges = [];
    if (nested) {
      for (const m of media) {
        for (const e of m?.relations?.edges || []) {
          extraEdges.push(...(e.node?.relations?.edges || []));
        }
      }
    }
    return { media, extraEdges, failedIds: [] };
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw err;
    if (err.status === 400 && nested) return fetchBatch(ids, ctx, false);
    if (err.status === 400 && ids.length > 1) {
      const mid = Math.ceil(ids.length / 2);
      const a = await fetchBatch(ids.slice(0, mid), ctx, false);
      const b = await fetchBatch(ids.slice(mid), ctx, false);
      return {
        media: [...a.media, ...b.media],
        extraEdges: [...a.extraEdges, ...b.extraEdges],
        failedIds: [...a.failedIds, ...b.failedIds],
      };
    }
    return { media: [], extraEdges: [], failedIds: [...ids] };
  }
}

/** One Jikan request for 1-level relations; last-resort fallback only. */
async function fetchJikanEdges(malId, ctx) {
  for (let attempt = 0; attempt <= 1; attempt++) {
    if (ctx.signal?.aborted) throw ctx.signal.reason || new Error("aborted");
    let res;
    try {
      res = await ctx.fetchImpl(`${JIKAN_API}/anime/${malId}/full`, { signal: ctx.signal });
    } catch (err) {
      if (isAbort(err, ctx.signal)) throw err;
      return [];
    }
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const relations = json?.data?.relations || [];
      return relations.flatMap((r) =>
        (r.entry || []).filter((e) => e.type === "anime").map((e) => ({
          relationType: r.relation,
          node: {
            id: e.mal_id, idMal: e.mal_id, isMAL: true,
            title: { romaji: e.name, english: e.name },
            coverImage: { large: e.images?.jpg?.image_url || null },
            format: "TV", type: "ANIME",
          },
        }))
      );
    }
    if (res.status === 429 && attempt === 0) {
      await ctx.sleep(retryAfterMs(res) ?? 1200, ctx.signal);
      continue;
    }
    return [];
  }
  return [];
}

/**
 * Resolve AniList id -> MAL id via ani.zip (the adapter already uses
 * it). Needed when the metadata winner is Kitsu: that shape carries
 * relations:{edges:[]} AND idMal:null, so if AniList BFS also fails
 * (403/429 from the viewer's IP) the Jikan fallback had no MAL id to
 * run with and the strip stayed hidden — the live One Piece /
 * Dragon Ball Super / Attack on Titan watch-page failure.
 */
async function resolveMalId(anilistId, ctx) {
  try {
    const res = await ctx.fetchImpl(`${ANIZIP_API}?anilist_id=${anilistId}`, { signal: ctx.signal });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return validId(data?.mappings?.mal_id || data?.mappings?.myanimelist_id);
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw err;
    return null;
  }
}

const validId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};


/**
 * Same-origin server Watch Order (functions/api/watch-order.js).
 * Returns {edges, complete, source} or null when the server has
 * nothing (empty/error/timeout) — the caller then runs browser BFS.
 */
async function fetchServerEdges(startId, malId, ctx, options, extra = {}) {
  if (!startId && !malId && !extra.kitsuId && !extra.title) return null;
  const params = new URLSearchParams();
  if (startId) params.set("anilist_id", String(startId));
  if (malId) params.set("mal_id", String(malId));
  if (extra.kitsuId) params.set("kitsu_id", String(extra.kitsuId));
  if (extra.title) params.set("title", extra.title);
  const base = options.serverUrl || "/api/watch-order";
  const controller = new AbortController();
  const onAbort = () => controller.abort(ctx.signal?.reason);
  if (ctx.signal?.aborted) throw ctx.signal.reason || new Error("aborted");
  ctx.signal?.addEventListener?.("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("watch-order server timeout")),
    options.serverTimeoutMs ?? 25000);
  try {
    const res = await ctx.fetchImpl(`${base}?${params}`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res?.ok) return null;
    const json = await res.json().catch(() => null);
    const edges = (json?.edges || []).filter((e) => isWatchOrderEdge(e) && e.node.id != null);
    if (!edges.length) return null;
    return { edges, complete: !!json.complete, source: json.source || "server" };
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw err;
    return null;
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener?.("abort", onAbort);
  }
}

/**
 * Collect every reachable watch-order relation edge for `anime`.
 * Never throws for network/HTTP failures (only aborts): partial
 * results are returned with `complete:false` and pushed through
 * `options.onProgress(edges, {complete})` as they arrive.
 * @returns {Promise<{edges:Array, complete:boolean, failedIds:number[],
 *   requests:number, fromCache:boolean, truncated:boolean}>}
 */
export async function collectFranchiseEdges(anime, signal, options = {}) {
  const ctx = {
    signal,
    fetchImpl: options.fetchImpl || ((...args) => fetch(...args)),
    sleep: options.sleep || defaultSleep,
    random: options.random || Math.random,
    maxRequests: options.maxRequests ?? BFS_MAX_REQUESTS,
    stats: { requests: 0 },
  };
  const batchSize = options.batchSize ?? BFS_BATCH_SIZE;
  const maxNodes = options.maxNodes ?? BFS_MAX_NODES;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  const seedEdges = dedupeEdges(edgesFromAnime(anime).filter(isWatchOrderEdge));
  let startId = validId(anime?.anilistId) || (!anime?.isMAL ? validId(anime?.id) : null);
  const malId = validId(anime?.idMal) || (anime?.isMAL ? validId(anime?.id) : null);
  const currentKeys = new Set(
    [nodeKey(anime), startId && `al:${startId}`, malId && `mal:${malId}`].filter(Boolean)
  );

  const edgeMap = new Map();
  const addEdges = (list) => {
    for (const e of dedupeEdges((list || []).filter(isWatchOrderEdge))) {
      const key = `${normalizeRelationType(e.relationType)}|${nodeKey(e.node)}`;
      if (!edgeMap.has(key)) edgeMap.set(key, e);
    }
  };
  const snapshot = () => [...edgeMap.values()];
  const uniqueNodeCount = () => {
    const keys = new Set();
    for (const e of edgeMap.values()) {
      const k = nodeKey(e.node);
      if (k && !currentKeys.has(k)) keys.add(k);
      // A MAL copy of an AniList entry (or vice versa) is one entry.
      const mal = e.node.idMal != null ? `mal:${Number(e.node.idMal)}` : null;
      if (mal && currentKeys.has(mal)) keys.delete(k);
    }
    return keys.size;
  };
  const progress = (complete) => { try { onProgress?.(snapshot(), { complete }); } catch { /* UI */ } };

  addEdges(seedEdges);

  // ── Cache: merge with seed, refresh only when incomplete or the
  // seed knows entries the cache does not (e.g. a new sequel). ──
  const cacheKey = startId ? String(startId) : (malId ? `mal_${malId}` : null);
  const cached = cacheKey ? readCache(cacheKey) : null;
  let priorCompleteCache = false;
  if (cached) {
    addEdges(cached.edges);
    priorCompleteCache = !!cached.complete;
    progress(cached.complete);
    const cachedKeys = new Set(cached.edges.map((e) => nodeKey(e.node)));
    const seedHasNew = seedEdges.some((e) => {
      const k = nodeKey(e.node);
      return k && !currentKeys.has(k) && !cachedKeys.has(k)
        && !(e.node.idMal != null && cachedKeys.has(`mal:${Number(e.node.idMal)}`));
    });
    if (cached.complete && !seedHasNew) {
      return { edges: snapshot(), complete: true, failedIds: [], requests: 0, fromCache: true, truncated: false };
    }
  }

  // ── Server-first: same-origin Pages Function BFS (AniList ->
  // Kitsu -> Jikan at the edge, KV-cached). Browser BFS below runs
  // only when the server returns nothing. ──
  if (options.server !== false && !signal?.aborted) {
    const server = await fetchServerEdges(startId, malId, ctx, options, {
      kitsuId: validId(anime?.kitsuId),
      title: anime?.title?.english || anime?.title?.romaji || (typeof anime?.title === "string" ? anime.title : null),
    });
    if (server) {
      addEdges(server.edges);
      const nodes = uniqueNodeCount();
      if (nodes >= 1) {
        progress(server.complete);
        if (cacheKey && !(priorCompleteCache && !server.complete)) {
          writeCache(cacheKey, snapshot(), server.complete);
        }
        return {
          edges: snapshot(), complete: server.complete, failedIds: [],
          requests: ctx.stats.requests, fromCache: false, truncated: false,
          source: server.source,
        };
      }
    }
  }

  // ── BFS queue: every discovered id is eventually fetched, none dropped. ──
  const seen = new Set();
  const queue = [];
  // Fetch likely hubs first (nodes referenced by many known edges):
  // their relations reveal the most new nodes, keeping batches full
  // and total requests near ceil(nodes/batchSize) on real franchises,
  // where the main entry links most movies/specials directly.
  const degree = new Map();
  let truncated = false;
  const enqueue = (id) => {
    const n = validId(id);
    if (!n) return;
    degree.set(n, (degree.get(n) || 0) + 1);
    if (seen.has(n)) return;
    if (seen.size >= maxNodes) { truncated = true; return; }
    seen.add(n);
    queue.push(n);
  };
  const enqueueEdges = (list) => {
    for (const e of list || []) {
      if (isWatchOrderEdge(e) && !e.node.isMAL) enqueue(e.node.id);
    }
  };

  let resolutionFailed = false;
  if (!startId && malId) {
    // MAL entry (Jikan/Kitsu winner): resolve to AniList, relations included.
    try {
      const data = await fetchAniList(RESOLVE_QUERY, { idMal: malId }, ctx);
      const media = data?.Media;
      if (media?.id) {
        startId = validId(media.id);
        currentKeys.add(`al:${startId}`);
        addEdges(media.relations?.edges || []);
        progress(false);
      } else resolutionFailed = true;
    } catch (err) {
      if (isAbort(err, signal)) throw err;
      resolutionFailed = true;
    }
  }
  if (startId) enqueue(startId);
  enqueueEdges(seedEdges);
  enqueueEdges(snapshot());

  const failedIds = [];
  const fetchedIds = new Set();
  while (queue.length) {
    if (signal?.aborted) throw signal.reason || new Error("aborted");
    queue.sort((a, b) => (degree.get(b) || 0) - (degree.get(a) || 0));
    const batch = queue.splice(0, batchSize);
    const { media, extraEdges, failedIds: batchFailed } = await fetchBatch(batch, ctx);
    failedIds.push(...batchFailed);
    for (const m of media) {
      if (m?.id != null) fetchedIds.add(Number(m.id));
      const relEdges = m?.relations?.edges || [];
      addEdges(relEdges);
      enqueueEdges(relEdges);
    }
    addEdges(extraEdges);
    enqueueEdges(extraEdges);
    progress(false);
  }

  let complete = !resolutionFailed && !truncated && failedIds.length === 0
    && !!startId && fetchedIds.has(startId);

  // ── Jikan fallback: AniList gave us nothing beyond an empty seed.
  // Kitsu-sourced objects have idMal:null — resolve it via ani.zip so
  // this fallback can run for AniList-route entries too. ──
  let effectiveMalId = malId;
  if (uniqueNodeCount() === 0 && !effectiveMalId && startId && !signal?.aborted) {
    effectiveMalId = await resolveMalId(startId, ctx);
    if (effectiveMalId) currentKeys.add(`mal:${effectiveMalId}`);
  }
  if (uniqueNodeCount() === 0 && effectiveMalId && !signal?.aborted) {
    const jikanEdges = await fetchJikanEdges(effectiveMalId, ctx);
    if (jikanEdges.length) {
      addEdges(jikanEdges);
      complete = false; // 1-level only; retry AniList on a later visit
      progress(false);
    }
  }

  // ── Cache write rules: never poison. ──
  const nodes = uniqueNodeCount();
  const finalKey = startId ? String(startId) : cacheKey;
  if (finalKey && !(priorCompleteCache && !complete)) {
    if (complete && nodes >= 1) writeCache(finalKey, snapshot(), true);
    else if (nodes >= 1 || complete) writeCache(finalKey, snapshot(), false); // ≤1h
    // incomplete + nothing collected: no cache, retry next visit
    if (cacheKey && cacheKey !== finalKey && (complete || nodes >= 1)) {
      writeCache(cacheKey, snapshot(), complete && nodes >= 1);
    }
  }

  // Client-seed D1 cache (no-Kitsu gap): fire-and-forget.
  if (complete && nodes >= 1 && startId && options.server !== false && !options.fetchImpl && !signal?.aborted) {
    try {
      ctx.fetchImpl(options.serverUrl || "/api/watch-order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ anilist_id: startId, mal_id: malId || null, complete: true, edges: snapshot() }),
        keepalive: true,
      }).catch(() => {});
    } catch { /* seeding is best-effort */ }
  }

  progress(complete);
  return {
    edges: snapshot(), complete, failedIds,
    requests: ctx.stats.requests, fromCache: false, truncated,
  };
}

export function useWatchOrder(anime) {
  const animeKey = anime?.id != null ? `${anime.isMAL ? "mal" : "al"}:${anime.id}` : null;
  // Re-run when the anime object gains relations / anilistId / idMal
  // (partial first paint, metadata source swap), not only on id change.
  // The complete-cache path makes re-runs network-free.
  const relationsKey = (anime?.relations?.edges || [])
    .map((e) => `${e?.relationType}:${e?.node?.isMAL ? "mal" : "al"}:${e?.node?.id}`)
    .join(",");
  const signature = anime
    ? [animeKey, anime.anilistId || "", anime.idMal || "", relationsKey].join("|")
    : null;

  // Instant paint from relations already present, then deepen via BFS.
  const instantChain = useMemo(
    () => (anime ? buildWatchOrder(anime, edgesFromAnime(anime)) : []),
    [anime]
  );
  const [deep, setDeep] = useState(null); // { animeKey, chain } best-so-far

  useEffect(() => {
    if (!anime || !signature) return;
    const controller = new AbortController();
    let cancelled = false;
    const apply = (edges) => {
      if (cancelled) return;
      const chain = buildWatchOrder(anime, edges);
      setDeep((prev) => {
        const prevChain = prev && prev.animeKey === animeKey ? prev.chain : [];
        return chain.length >= prevChain.length ? { animeKey, chain } : prev;
      });
    };
    collectFranchiseEdges(anime, controller.signal, { onProgress: apply })
      .then((result) => apply(result.edges))
      .catch(() => { /* aborted; best-so-far chain stays */ });
    return () => { cancelled = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const deepChain = deep && deep.animeKey === animeKey ? deep.chain : [];
  return deepChain.length >= instantChain.length ? deepChain : instantChain;
}
