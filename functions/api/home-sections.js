// GET /api/home-sections?section=trending|popular|new|completed|upcoming|top-movies|most-viewed-day|most-viewed-week|most-viewed-month|schedule&start=&end=
// Server-side KV cache for home rows (2026-12-28). Browser-direct AniList
// calls from every visitor hit 429/timeout and sections showed NO DATA;
// an empty result could overwrite good local cache. Here one upstream
// fetch serves everyone from KV (ANIKO_CACHE), stale-while-revalidate,
// and a failed/empty upstream NEVER overwrites the last-good blob.
// Fail-soft: empty media => client falls back to its existing fetch.

const ANIME_QUERY = `
  query ($page: Int, $sort: [MediaSort], $status_in: [MediaStatus], $status: MediaStatus, $season: MediaSeason, $seasonYear: Int, $startDate_greater: FuzzyDateInt, $startDate_lesser: FuzzyDateInt) {
    Page(page: $page, perPage: 24) {
      pageInfo { total hasNextPage lastPage }
      media(type: ANIME, sort: $sort, status_in: $status_in, status: $status, season: $season, seasonYear: $seasonYear, startDate_greater: $startDate_greater, startDate_lesser: $startDate_lesser, isAdult: false) {
        id
        title { romaji english native }
        coverImage { extraLarge large medium }
        bannerImage
        description
        genres
        episodes
        nextAiringEpisode { airingAt episode }
        trailer { id site thumbnail }
        format
        status
        seasonYear
        averageScore
        isAdult
      }
    }
  }
`;

const TOP_MOVIES_QUERY = `
  query ($page: Int) {
    Page(page: $page, perPage: 10) {
      media(type: ANIME, format: MOVIE, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false) {
        id
        title { romaji english native }
        coverImage { extraLarge large medium }
        bannerImage
        format
        seasonYear
        episodes
        averageScore
      }
    }
  }
`;

function tomorrowInt(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  return parseInt(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`, 10);
}

function currentSeason(now = new Date()) {
  const m = now.getMonth();
  return { season: m < 3 ? 'WINTER' : m < 6 ? 'SPRING' : m < 9 ? 'SUMMER' : 'FALL', seasonYear: now.getFullYear() };
}

export const SCHEDULE_QUERY = `
  query ($page: Int, $airingAt_greater: Int, $airingAt_lesser: Int) {
    Page(page: $page, perPage: 50) {
      pageInfo { total hasNextPage }
      airingSchedules(airingAt_greater: $airingAt_greater, airingAt_lesser: $airingAt_lesser, sort: TIME) {
        id airingAt episode
        media { id title { romaji english native } coverImage { extraLarge large medium } bannerImage format popularity isAdult }
      }
    }
  }
`;

export const SECTIONS = {
  trending: { ttl: 30 * 60, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC', 'POPULARITY_DESC'] }), jikan: '/top/anime?filter=airing&limit=24' },
  popular: { ttl: 6 * 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['POPULARITY_DESC'] }), jikan: '/top/anime?filter=bypopularity&limit=24' },
  new: { ttl: 30 * 60, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['START_DATE_DESC'], status_in: ['RELEASING', 'FINISHED'], startDate_greater: 20000000, startDate_lesser: tomorrowInt() }), jikan: '/top/anime?filter=airing&limit=24' },
  completed: { ttl: 6 * 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['END_DATE_DESC'], status_in: ['FINISHED'] }), jikan: '/top/anime?limit=24' },
  upcoming: { ttl: 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC'], status_in: ['NOT_YET_RELEASED'] }), jikan: '/seasons/upcoming?limit=24' },
  'top-movies': { ttl: 6 * 3600, query: TOP_MOVIES_QUERY, variables: () => ({ page: 1 }), jikan: '/top/anime?type=movie&limit=10' },
  // Most Viewed has NO Jikan fallback: Jikan top/airing is the same list
  // for day/week/month, and server refresh seeded it into each distinct
  // KV key, making all three tabs identical. AniList-only; on failure
  // last-good KV is kept and the client seeds its distinct AniList list.
  'most-viewed-day': { ttl: 30 * 60, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC'], status: 'RELEASING' }), jikan: null },
  // Day = trending right now; Week = trending recent window; Month = most
  // Week KV v3: v2 was score-seeded (Hunter x Hunter #1, not trending).
  // popular this season. (seasonYear alone is ignored by AniList and gave
  // all-time old titles; Week KV was seeded with Day data — key bumped v2.)
  // Season filter returned empty at season boundary (2026-12-29) -> blank.
  // Recent-window sorts stay distinct and current year-round.
  'most-viewed-week': { ttl: 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC', 'POPULARITY_DESC'], status_in: ['RELEASING', 'FINISHED'], startDate_greater: (new Date().getFullYear() - 1) * 10000 + 101 }), jikan: null },
  'most-viewed-month': { ttl: 6 * 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['POPULARITY_DESC'], status_in: ['RELEASING', 'FINISHED'], startDate_greater: (new Date().getFullYear() - 1) * 10000 + 101 }), jikan: null },
  schedule: { ttl: 15 * 60, kind: 'schedule', query: SCHEDULE_QUERY },
};

export function cleanMedia(media) {
  if (!Array.isArray(media)) return [];
  const seen = new Set();
  return media.filter(a => {
    if (!a || a.isAdult === true) return false;
    if (Array.isArray(a.genres) && a.genres.some(g => typeof g === 'string' && g.toLowerCase() === 'hentai')) return false;
    if (a.id != null) { if (seen.has(a.id)) return false; seen.add(a.id); }
    return true;
  });
}

export function mapJikan(j) {
  if (!j) return null;
  return {
    id: j.mal_id, idMal: j.mal_id, isMAL: true,
    title: { romaji: j.title, english: j.title_english || j.title, native: j.title_japanese },
    coverImage: { extraLarge: j.images?.jpg?.large_image_url, large: j.images?.jpg?.image_url, medium: j.images?.jpg?.small_image_url },
    bannerImage: j.trailer?.images?.maximum_image_url || null,
    episodes: j.episodes,
    status: j.status === 'Currently Airing' ? 'RELEASING' : j.status === 'Finished Airing' ? 'FINISHED' : 'NOT_YET_RELEASED',
    format: j.type === 'Movie' ? 'MOVIE' : (j.type?.toUpperCase() || 'TV'),
    averageScore: j.score ? Math.round(j.score * 10) : null,
    genres: j.genres?.map(g => g.name) || [],
    description: j.synopsis,
    seasonYear: j.year || j.aired?.prop?.from?.year,
    isAdult: j.rating?.includes('Rx') || false,
  };
}

export function cleanSchedule(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  return entries.filter(e => {
    if (!e || !Number.isFinite(Number(e.airingAt)) || !e.media?.id || e.media.isAdult === true) return false;
    const key = `${e.media.id}|${e.episode}|${e.airingAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function fetchAniList(section, fetchImpl, params) {
  const variables = section.kind === 'schedule'
    ? { page: 1, airingAt_greater: params.start, airingAt_lesser: params.end }
    : section.variables();
  const res = await fetchImpl('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: section.query, variables }), signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const data = await res.json();
  if (data.errors?.length) throw new Error(data.errors[0]?.message || 'AniList error');
  const page = data.data?.Page;
  if (section.kind === 'schedule') {
    const entries = cleanSchedule(page?.airingSchedules);
    if (!entries.length) throw new Error('AniList empty');
    return { entries, pageInfo: page.pageInfo || { total: entries.length } };
  }
  const media = cleanMedia(page?.media);
  if (!media.length) throw new Error('AniList empty');
  return { media, pageInfo: page.pageInfo || { total: media.length, hasNextPage: false } };
}

async function fetchJikan(section, fetchImpl) {
  const res = await fetchImpl(`https://api.jikan.moe/v4${section.jikan}${section.jikan.includes('?') ? '&' : '?'}sfw=true`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Jikan ${res.status}`);
  const data = await res.json();
  const media = cleanMedia((data.data || []).map(mapJikan));
  if (!media.length) throw new Error('Jikan empty');
  return { media, pageInfo: { total: media.length, hasNextPage: false } };
}


const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// Jikan weekly schedules as AniList-blocked fallback. Broadcast time is JST
// (UTC+9); site schedule days are Asia/Dhaka (UTC+6), so Dhaka time is
// JST minus 3h. Entries are placed inside the requested day window.
export function mapJikanSchedule(data, params) {
  const entries = [];
  for (const j of data || []) {
    const m = mapJikan(j);
    if (!m || m.isAdult) continue;
    const t = /^([0-9]{1,2}):([0-9]{2})/.exec(j.broadcast?.time || '');
    let offset = 12 * 3600;
    if (t) {
      offset = ((Number(t[1]) - 3 + 24) % 24) * 3600 + Number(t[2]) * 60;
    }
    entries.push({
      id: `jikan-${j.mal_id}-${params.start}`,
      airingAt: params.start + offset,
      episode: null,
      media: { id: m.id, idMal: m.idMal, isMAL: true, title: m.title, coverImage: m.coverImage, bannerImage: m.bannerImage, format: m.format, popularity: j.members || 0, isAdult: false },
    });
  }
  return cleanSchedule(entries).sort((a, b) => a.airingAt - b.airingAt);
}

async function fetchJikanSchedule(fetchImpl, params) {
  if (!params) throw new Error('no params');
  // Weekday of the requested day in Asia/Dhaka.
  const dhaka = new Date((params.start + 6 * 3600) * 1000);
  const day = WEEKDAYS[dhaka.getUTCDay()];
  const res = await fetchImpl(`https://api.jikan.moe/v4/schedules?filter=${day}&sfw=true&limit=25`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Jikan ${res.status}`);
  const data = await res.json();
  const entries = mapJikanSchedule(data.data, params);
  if (!entries.length) throw new Error('Jikan schedule empty');
  return { entries, pageInfo: { total: entries.length } };
}

// Returns fresh payload or null; never throws, never returns empty media.
export async function fetchUpstream(section, fetchImpl = fetch, params) {
  try { return await fetchAniList(section, fetchImpl, params); } catch { /* fall through */ }
  if (section.kind === 'schedule') {
    try { return await fetchJikanSchedule(fetchImpl, params); } catch { return null; }
  }
  if (!section.jikan) return null;
  try { return await fetchJikan(section, fetchImpl); } catch { return null; }
}

export function kvKey(name, params) {
  return name === 'schedule' ? `home:v1:schedule:${params.start}` : name === 'most-viewed-week' ? 'home:v3:most-viewed-week' : name.startsWith('most-viewed') ? `home:v2:${name}` : `home:v1:${name}`;
}
export function payloadItems(payload) {
  return payload?.media?.length ? payload.media : payload?.entries?.length ? payload.entries : [];
}
// Valid schedule window: finite, end>start, span <= 2 days, not far past/future.
export function parseScheduleParams(url) {
  const start = Number(url.searchParams.get('start'));
  const end = Number(url.searchParams.get('end'));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 2 * 86400) return null;
  if (start < now - 7 * 86400 || start > now + 35 * 86400) return null;
  return { start: Math.floor(start), end: Math.floor(end) };
}

// Rolling schedule guarantee: a brand-new far date (16th, 17th, ... 31st)
// has no KV seed yet and server AniList/Jikan are blocked from Cloudflare,
// so it showed NO SCHEDULE. Weekly anime air same weekday/time, so derive
// from previous week's KV entries (+7 days, episode +1), cache in KV for
// fast load, and mark derived/stale so a real client-seed replaces it.
export function deriveScheduleEntries(entries, params) {
  return cleanSchedule(entries)
    .map(e => ({ ...e, id: `derived-${e.id}-${params.start}`, airingAt: e.airingAt + 7 * 86400,
      episode: Number.isFinite(Number(e.episode)) && e.episode != null ? Number(e.episode) + 1 : e.episode }))
    .filter(e => e.airingAt >= params.start && e.airingAt < params.end)
    .sort((a, b) => a.airingAt - b.airingAt);
}

export async function refreshSection(env, name, fetchImpl = fetch, params) {
  const payload = await fetchUpstream(SECTIONS[name], fetchImpl, params);
  if (!payloadItems(payload).length) return null; // keep last-good KV untouched
  const blob = { fetchedAt: Date.now(), ...payload };
  await env.ANIKO_CACHE.put(kvKey(name, params), JSON.stringify(blob), { expirationTtl: 7 * 24 * 3600 });
  return blob;
}

// Edge/browser cache: fresh KV blob (60s) may sit in CDN 5m and be served
// stale 10m while revalidating, so repeat/hard-refresh loads skip the
// Function+KV hop. Stale/derived/fallback (30s) gets a shorter CDN window.
// Miss/error (0) is never cached, so a blank can never stick.
function json(body, maxAge = 60) {
  const headers = { 'Content-Type': 'application/json' };
  if (maxAge > 0) {
    const sMaxAge = maxAge >= 60 ? 300 : 120;
    headers['Cache-Control'] = `public, max-age=${maxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=600`;
    headers['CDN-Cache-Control'] = `public, s-maxage=${sMaxAge}, stale-while-revalidate=600`;
  } else {
    headers['Cache-Control'] = 'no-store';
    headers['CDN-Cache-Control'] = 'no-store';
  }
  return new Response(JSON.stringify(body), { headers });
}

// Edge Cache API wrapper: s-maxage alone does not cache Pages Functions
// (cf-cache-status stayed DYNAMIC), so store cacheable GET responses in
// caches.default — repeat hits in a colo skip Function+KV entirely.
export async function onRequestGet(context) {
  const edgeKey = new Request(context.request.url, { method: 'GET' });
  try {
    const hit = await caches.default.match(edgeKey);
    if (hit) return hit;
  } catch { /* local dev */ }
  const res = await handleGet(context);
  if (res.status === 200 && (res.headers.get('cache-control') || '').includes('s-maxage')) {
    if (typeof caches !== 'undefined') context.waitUntil?.(caches.default.put(edgeKey, res.clone()).catch(() => {}));
  }
  return res;
}

async function handleGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  // Batched read: ?sections=trending,popular,most-viewed-day — one request,
  // parallel KV gets, same per-section shape as single-section responses.
  const batch = url.searchParams.get('sections');
  if (batch) {
    const names = [...new Set(batch.split(',').map(n => n.trim()))]
      .filter(n => SECTIONS[n] && SECTIONS[n].kind !== 'schedule').slice(0, 10);
    if (!names.length) return json({ success: false, sections: {} }, 0);
    const shapeOne = (blob, cached) => ({ success: !!blob, media: blob?.media || [], pageInfo: blob?.pageInfo || { total: 0 }, cached });
    try {
      const entries = await Promise.all(names.map(async name => {
        const section = SECTIONS[name];
        if (!env.ANIKO_CACHE) return [name, shapeOne(await fetchUpstream(section, fetch), 'miss')];
        const raw = await env.ANIKO_CACHE.get(kvKey(name));
        const cached = raw ? JSON.parse(raw) : null;
        const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
        if (payloadItems(cached).length && age < section.ttl) return [name, shapeOne(cached, 'fresh')];
        if (payloadItems(cached).length) {
          waitUntil?.(refreshSection(env, name, fetch).catch(() => {}));
          return [name, shapeOne(cached, 'stale')];
        }
        waitUntil?.(refreshSection(env, name, fetch).catch(() => {}));
        // No trending fallback for Most Viewed: it made Day/Week/Month
        // silently identical. Miss => client fetches its distinct
        // AniList list for that tab and seeds this key.
        return [name, shapeOne(null, 'miss')];
      }));
      const sections = Object.fromEntries(entries);
      const anyData = entries.some(([, v]) => v.media.length);
      return json({ success: anyData, sections }, anyData ? 60 : 0);
    } catch {
      return json({ success: false, sections: {} }, 0);
    }
  }
  const name = url.searchParams.get('section');
  const section = SECTIONS[name];
  if (!section) return json({ success: false, media: [], entries: [] }, 0);
  const params = section.kind === 'schedule' ? parseScheduleParams(url) : undefined;
  if (section.kind === 'schedule' && !params) return json({ success: false, entries: [] }, 0);
  const shape = (blob, cached) => section.kind === 'schedule'
    ? { success: !!blob, entries: blob?.entries || [], pageInfo: blob?.pageInfo || { total: 0 }, cached, derived: !!blob?.derived, fetchedAt: blob?.fetchedAt || null }
    : { success: !!blob, media: blob?.media || [], pageInfo: blob?.pageInfo || { total: 0 }, cached };
  try {
    if (!env.ANIKO_CACHE) {
      const fresh = await fetchUpstream(section, fetch, params);
      return json(shape(fresh, 'miss'));
    }
    const raw = await env.ANIKO_CACHE.get(kvKey(name, params));
    const cached = raw ? JSON.parse(raw) : null;
    const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
    if (payloadItems(cached).length && age < section.ttl) return json(shape(cached, 'fresh'));
    if (payloadItems(cached).length) {
      // Stale-while-revalidate: serve last-good now, refresh in background.
      waitUntil?.(refreshSection(env, name, fetch, params).catch(() => {}));
      return json(shape(cached, 'stale'), 30);
    }
    // KV miss: never block client on blocked upstream (8s+). Return empty
    // immediately so client falls back to browser fetch + seeds KV.
    waitUntil?.(refreshSection(env, name, fetch, params).catch(() => {}));
    if (section.kind === 'schedule') {
      const prevRaw = await env.ANIKO_CACHE.get(kvKey(name, { start: params.start - 7 * 86400 }));
      const prev = prevRaw ? JSON.parse(prevRaw) : null;
      const derived = deriveScheduleEntries(prev?.entries, params);
      if (derived.length) {
        const blob = { fetchedAt: Date.now() - section.ttl * 1000, derived: true, entries: derived, pageInfo: { total: derived.length } };
        await env.ANIKO_CACHE.put(kvKey(name, params), JSON.stringify(blob), { expirationTtl: 7 * 24 * 3600 });
        return json(shape(blob, 'derived'), 30);
      }
    }
    // No trending fallback for Most Viewed (see batch path): a miss
    // sends the client to its distinct per-tab AniList fetch + seed.
    return json(shape(null, 'miss'), 0);
  } catch {
    return json({ success: false, media: [], entries: [] }, 0);
  }
}

// Client-seeded KV: server-side AniList/Jikan are blocked from Cloudflare
// (verified live 2026-12-28), so a visitor whose browser fetch succeeded
// seeds the last-good blob for everyone else. Only accepted when KV is
// missing or older than half the section TTL (anti-churn).
export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  const name = url.searchParams.get('section');
  const section = SECTIONS[name];
  if (!section || !env.ANIKO_CACHE) return json({ success: false }, 0);
  const params = section.kind === 'schedule' ? parseScheduleParams(url) : undefined;
  if (section.kind === 'schedule' && !params) return json({ success: false }, 0);
  try {
    const body = await request.json();
    const items = section.kind === 'schedule'
      ? cleanSchedule(body?.entries).filter(e => e.airingAt >= params.start && e.airingAt < params.end).slice(0, 100)
      : cleanMedia(body?.media).filter(a => Number.isFinite(Number(a.id))).slice(0, 30);
    if (!items.length) return json({ success: false }, 0);
    const raw = await env.ANIKO_CACHE.get(kvKey(name, params));
    const cached = raw ? JSON.parse(raw) : null;
    const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
    if (payloadItems(cached).length && !cached.derived && age < section.ttl / 2) return json({ success: true, seeded: false }, 0);
    const blob = section.kind === 'schedule'
      ? { fetchedAt: Date.now(), entries: items, pageInfo: body.pageInfo || { total: items.length } }
      : { fetchedAt: Date.now(), media: items, pageInfo: body.pageInfo || { total: items.length } };
    await env.ANIKO_CACHE.put(kvKey(name, params), JSON.stringify(blob), { expirationTtl: 7 * 24 * 3600 });
    return json({ success: true, seeded: true }, 0);
  } catch {
    return json({ success: false }, 0);
  }
}
