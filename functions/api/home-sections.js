// GET /api/home-sections?section=trending|popular|new|completed|upcoming|top-movies
// Server-side KV cache for home rows (2026-12-28). Browser-direct AniList
// calls from every visitor hit 429/timeout and sections showed NO DATA;
// an empty result could overwrite good local cache. Here one upstream
// fetch serves everyone from KV (ANIKO_CACHE), stale-while-revalidate,
// and a failed/empty upstream NEVER overwrites the last-good blob.
// Fail-soft: empty media => client falls back to its existing fetch.

const ANIME_QUERY = `
  query ($page: Int, $sort: [MediaSort], $status_in: [MediaStatus], $startDate_greater: FuzzyDateInt, $startDate_lesser: FuzzyDateInt) {
    Page(page: $page, perPage: 24) {
      pageInfo { total hasNextPage lastPage }
      media(type: ANIME, sort: $sort, status_in: $status_in, startDate_greater: $startDate_greater, startDate_lesser: $startDate_lesser, isAdult: false) {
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

export const SECTIONS = {
  trending: { ttl: 30 * 60, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC', 'POPULARITY_DESC'] }), jikan: '/top/anime?filter=airing&limit=24' },
  popular: { ttl: 6 * 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['POPULARITY_DESC'] }), jikan: '/top/anime?filter=bypopularity&limit=24' },
  new: { ttl: 30 * 60, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['START_DATE_DESC'], status_in: ['RELEASING', 'FINISHED'], startDate_greater: 20000000, startDate_lesser: tomorrowInt() }), jikan: '/top/anime?filter=airing&limit=24' },
  completed: { ttl: 6 * 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['END_DATE_DESC'], status_in: ['FINISHED'] }), jikan: '/top/anime?limit=24' },
  upcoming: { ttl: 3600, query: ANIME_QUERY, variables: () => ({ page: 1, sort: ['TRENDING_DESC'], status_in: ['NOT_YET_RELEASED'] }), jikan: '/seasons/upcoming?limit=24' },
  'top-movies': { ttl: 6 * 3600, query: TOP_MOVIES_QUERY, variables: () => ({ page: 1 }), jikan: '/top/anime?type=movie&limit=10' },
};

export function cleanMedia(media) {
  if (!Array.isArray(media)) return [];
  return media.filter(a => a && a.isAdult !== true &&
    !(Array.isArray(a.genres) && a.genres.some(g => typeof g === 'string' && g.toLowerCase() === 'hentai')));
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

async function fetchAniList(section, fetchImpl) {
  const res = await fetchImpl('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: section.query, variables: section.variables() }), signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const data = await res.json();
  if (data.errors?.length) throw new Error(data.errors[0]?.message || 'AniList error');
  const page = data.data?.Page;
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

// Returns fresh payload or null; never throws, never returns empty media.
export async function fetchUpstream(section, fetchImpl = fetch) {
  try { return await fetchAniList(section, fetchImpl); } catch { /* fall through */ }
  try { return await fetchJikan(section, fetchImpl); } catch { return null; }
}

export async function refreshSection(env, name, fetchImpl = fetch) {
  const payload = await fetchUpstream(SECTIONS[name], fetchImpl);
  if (!payload?.media?.length) return null; // keep last-good KV untouched
  const blob = { fetchedAt: Date.now(), ...payload };
  await env.ANIKO_CACHE.put(`home:v1:${name}`, JSON.stringify(blob), { expirationTtl: 7 * 24 * 3600 });
  return blob;
}

function json(body, maxAge = 60) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` },
  });
}

export async function onRequestGet({ request, env, waitUntil }) {
  const name = new URL(request.url).searchParams.get('section');
  const section = SECTIONS[name];
  if (!section) return json({ success: false, media: [] }, 0);
  try {
    if (!env.ANIKO_CACHE) {
      const fresh = await fetchUpstream(section);
      return json({ success: !!fresh, media: fresh?.media || [], pageInfo: fresh?.pageInfo || { total: 0 } });
    }
    const raw = await env.ANIKO_CACHE.get(`home:v1:${name}`);
    const cached = raw ? JSON.parse(raw) : null;
    const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
    if (cached?.media?.length && age < section.ttl) {
      return json({ success: true, media: cached.media, pageInfo: cached.pageInfo, cached: 'fresh' });
    }
    if (cached?.media?.length) {
      // Stale-while-revalidate: serve last-good now, refresh in background.
      waitUntil?.(refreshSection(env, name).catch(() => {}));
      return json({ success: true, media: cached.media, pageInfo: cached.pageInfo, cached: 'stale' }, 30);
    }
    const fresh = await refreshSection(env, name);
    return json({ success: !!fresh, media: fresh?.media || [], pageInfo: fresh?.pageInfo || { total: 0 }, cached: 'miss' }, fresh ? 60 : 0);
  } catch {
    return json({ success: false, media: [] }, 0);
  }
}

// Client-seeded KV: server-side AniList/Jikan are blocked from Cloudflare
// (verified live 2026-12-28), so a visitor whose browser fetch succeeded
// seeds the last-good blob for everyone else. Only accepted when KV is
// missing or older than half the section TTL (anti-churn).
export async function onRequestPost({ request, env }) {
  const name = new URL(request.url).searchParams.get('section');
  const section = SECTIONS[name];
  if (!section || !env.ANIKO_CACHE) return json({ success: false }, 0);
  try {
    const body = await request.json();
    const media = cleanMedia(body?.media).filter(a => Number.isFinite(Number(a.id))).slice(0, 30);
    if (!media.length) return json({ success: false }, 0);
    const raw = await env.ANIKO_CACHE.get(`home:v1:${name}`);
    const cached = raw ? JSON.parse(raw) : null;
    const age = cached ? (Date.now() - cached.fetchedAt) / 1000 : Infinity;
    if (cached?.media?.length && age < section.ttl / 2) return json({ success: true, seeded: false }, 0);
    await env.ANIKO_CACHE.put(`home:v1:${name}`,
      JSON.stringify({ fetchedAt: Date.now(), media, pageInfo: body.pageInfo || { total: media.length } }),
      { expirationTtl: 7 * 24 * 3600 });
    return json({ success: true, seeded: true }, 0);
  } catch {
    return json({ success: false }, 0);
  }
}
