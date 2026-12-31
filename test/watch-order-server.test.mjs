// Server-backed Watch Order: functions/api/watch-order.js with mocked
// fetch/env (AniList / Kitsu / Jikan / ani.zip / D1 / KV), plus the
// frontend hook's server-first behaviour and the middleware exemption.
import { handleWatchOrder } from '../functions/api/watch-order.js';
import { buildWatchOrder } from '../src/utils/watchOrder.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const resp = (status, body) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => null },
  json: async () => body,
});
const req = (qs) => ({ url: `https://tenzoraonline.cv/api/watch-order?${qs}` });

// ── Mocks ────────────────────────────────────────────────────────────
function mockKV(seed = {}) {
  const store = new Map(Object.entries(seed));
  const puts = [];
  return {
    store, puts,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, opts) => { store.set(k, v); puts.push({ k, opts }); },
  };
}
function mockD1(rows = []) {
  const queries = [];
  return {
    queries,
    prepare(sql) {
      return {
        bind(...binds) {
          queries.push({ sql, binds });
          return {
            all: async () => ({
              results: rows.filter((r) => {
                const col = /WHERE (provider_\w+) = \?/.exec(sql)?.[1];
                if (col) return r[col] != null && binds.includes(String(r[col]));
                return [r.provider_anilist, r.provider_mal, r.provider_kitsu, r.title_english, r.title_romaji]
                  .some((v) => v != null && binds.includes(String(v)));
              }),
            }),
            first: async () => rows[0] || null,
          };
        },
      };
    },
  };
}
const d1Row = (al, mal, kitsu, title) => ({
  provider_anilist: al != null ? String(al) : null,
  provider_mal: mal != null ? String(mal) : null,
  provider_kitsu: kitsu != null ? String(kitsu) : null,
  title_english: title, title_romaji: title, format: 'TV',
  season_year: 2000, episode_count: 12, image: 'd1-' + kitsu, banner_image: null,
});

// Kitsu graph: Map kitsuId -> [{role, dest, subtype, title, year}]
function kitsuFetch(graph, calls, { fail = false } = {}) {
  return async (url) => {
    const u = String(url);
    calls.push(u);
    if (fail) return resp(500, {});
    const m = /\/anime\/(\d+)\/media-relationships/.exec(u);
    if (!m) return resp(404, {});
    const rels = graph.get(Number(m[1])) || [];
    const offset = Number(new URL(u).searchParams.get('page[offset]') || 0);
    const page = rels.slice(offset, offset + 20);
    const body = {
      data: page.map((r, i) => ({
        id: String(offset + i), type: 'mediaRelationships',
        attributes: { role: r.role },
        relationships: { destination: { data: { type: 'anime', id: String(r.dest) } } },
      })),
      included: page.map((r) => ({
        id: String(r.dest), type: 'anime',
        attributes: {
          canonicalTitle: r.title || 'K' + r.dest,
          titles: { en: r.title || 'K' + r.dest, en_jp: 'K' + r.dest },
          subtype: r.subtype || 'movie',
          startDate: `${r.year || 2005}-01-01`,
          episodeCount: 1, status: 'finished',
          posterImage: { large: 'poster-' + r.dest },
          coverImage: { large: 'banner-' + r.dest },
        },
      })),
      links: offset + 20 < rels.length
        ? { next: `https://kitsu.io/api/edge/anime/${m[1]}/media-relationships?include=destination&page%5Blimit%5D=20&page%5Boffset%5D=${offset + 20}` }
        : {},
      meta: { count: rels.length },
    };
    return resp(200, body);
  };
}
const anizipFetch = (calls, map = {}) => async (url) => {
  const u = String(url);
  calls.push(u);
  const q = new URL(u).searchParams;
  const kitsu = q.get('kitsu_id');
  if (kitsu && map[kitsu]) return resp(200, { mappings: map[kitsu] });
  if (kitsu) return resp(200, { mappings: { kitsu_id: Number(kitsu), anilist_id: 10000 + Number(kitsu), mal_id: 20000 + Number(kitsu) } });
  if (q.get('anilist_id') === '21') return resp(200, { mappings: { anilist_id: 21, mal_id: 21, kitsu_id: 12 } });
  return resp(404, {});
};
function router(handlers, calls) {
  return async (url, opts) => {
    const u = String(url);
    if (u.includes('graphql.anilist.co')) { calls.push(u); return handlers.anilist ? handlers.anilist(u, opts) : resp(403, {}); }
    if (u.includes('kitsu.io')) return handlers.kitsu(u, opts);
    if (u.includes('api.ani.zip')) return handlers.anizip(u, opts);
    if (u.includes('api.jikan.moe')) { calls.push(u); return handlers.jikan ? handlers.jikan(u, opts) : resp(500, {}); }
    calls.push(u);
    return resp(404, {});
  };
}
const body = async (res) => { ok(res.status === 200, 'status 200'); return res.json(); };

// ── 1. AniList 403 -> Kitsu OP-scale, paginated, D1 + ani.zip enrich
{
  const calls = [];
  const graph = new Map();
  const rels = [];
  for (let i = 0; i < 86; i++) rels.push({ role: i % 3 ? 'side_story' : 'summary', dest: 100 + i, subtype: 'movie', year: 2000 + (i % 25) });
  rels.push({ role: 'adaptation', dest: 999, subtype: 'movie' });   // excluded
  rels.push({ role: 'character', dest: 998, subtype: 'movie' });    // excluded
  rels.push({ role: 'alternative_version', dest: 997, subtype: 'TV', year: 2023 });
  graph.set(12, rels);                       // 89 relations, 5 pages
  graph.set(997, [{ role: 'alternative_version', dest: 12, subtype: 'TV' }]);
  const kv = mockKV();
  const d1 = mockD1([d1Row(21, 21, 12, 'One Piece'), d1Row(555, 556, 100, 'D1 Movie')]);
  const fetchImpl = router({
    kitsu: kitsuFetch(graph, calls),
    anizip: anizipFetch(calls),
  }, calls);
  const out = await body(await handleWatchOrder({
    request: req('anilist_id=21'), env: { ANIKO_CACHE: kv, DB: d1 }, fetchImpl,
  }));
  ok(out.success && out.source === 'kitsu', 'OP source=kitsu got ' + out.source);
  ok(out.complete === true, 'OP complete');
  ok(out.edges.length === 87, 'OP edges=87 (89-2 excluded) got ' + out.edges.length);
  ok(out.edges.every((e) => e.node.id != null && e.node.coverImage.large), 'OP all linkable + poster');
  ok(!out.edges.some((e) => e.node.kitsuId === 999 || e.node.kitsuId === 998), 'OP adaptation/character excluded');
  const d1Edge = out.edges.find((e) => e.node.kitsuId === 100);
  ok(d1Edge.node.id === 555 && d1Edge.node.idMal === 556 && !d1Edge.node.isMAL, 'OP D1 enrich resolves linkable id');
  ok(calls.filter((u) => u.includes('/anime/12/media-relationships')).length === 5, 'OP paginated 5 pages');
  ok(kv.puts.length === 1 && kv.puts[0].k === 'watchorder:v3:al:21'
    && kv.puts[0].opts.expirationTtl === 24 * 3600, 'OP KV tiered TTL put ' + JSON.stringify(kv.puts));
  // Chain builds with current marked, strip would show
  const chain = buildWatchOrder(
    { id: 21, title: { english: 'One Piece' }, format: 'TV', type: 'ANIME', seasonYear: 1999 }, out.edges);
  ok(chain.length === 88 && chain.filter((c) => c.isActive).length === 1, 'OP chain 88 len=' + chain.length);
}

// ── 2. AniList success complete -> Kitsu never called
{
  const calls = [];
  const media = (id, year, edges = []) => ({
    id, idMal: id + 500, title: { english: 'A' + id, romaji: 'A' + id },
    coverImage: { large: 'p' + id }, bannerImage: null, format: 'TV', type: 'ANIME',
    status: 'FINISHED', episodes: 12, seasonYear: year,
    startDate: { year, month: 1, day: 1 }, relations: { edges },
  });
  const edge = (relationType, node) => ({ relationType, node: { ...node, relations: undefined } });
  const nodes = [media(1, 2019), media(2, 2021), media(3, 2023)];
  nodes[0].relations.edges = [edge('SEQUEL', nodes[1])];
  nodes[1].relations.edges = [edge('PREQUEL', nodes[0]), edge('SEQUEL', nodes[2])];
  nodes[2].relations.edges = [edge('PREQUEL', nodes[1])];
  const fetchImpl = router({
    anilist: async (u, opts) => {
      const vars = JSON.parse(opts.body).variables;
      return resp(200, { data: { Page: { media: nodes.filter((n) => vars.ids.includes(n.id)) } } });
    },
    kitsu: async () => { throw new Error('kitsu must not be called'); },
    anizip: anizipFetch(calls),
  }, calls);
  const out = await body(await handleWatchOrder({
    request: req('anilist_id=2'), env: { ANIKO_CACHE: mockKV(), DB: mockD1([]) }, fetchImpl,
  }));
  ok(out.source === 'anilist' && out.complete && out.edges.length === 2,
    'anilist complete middle entry ' + JSON.stringify({ s: out.source, n: out.edges.length }));
}

// ── 3. Kitsu fail -> Jikan last resort, partial, 1h KV
{
  const calls = [];
  const kv = mockKV();
  const fetchImpl = router({
    kitsu: kitsuFetch(new Map(), calls, { fail: true }),
    anizip: anizipFetch(calls, {}),
    jikan: async () => resp(200, { data: { relations: [
      { relation: 'Sequel', entry: [{ mal_id: 25777, type: 'anime', name: 'AoT S2', images: { jpg: { image_url: 'x' } } }] },
      { relation: 'Adaptation', entry: [{ mal_id: 1, type: 'manga', name: 'Manga' }] },
    ] } }),
  }, calls);
  // mal start, D1 gives kitsu id so Kitsu is attempted first
  const d1 = mockD1([d1Row(16498, 16498, 8671, 'Attack on Titan')]);
  const out = await body(await handleWatchOrder({
    request: req('mal_id=16498'), env: { ANIKO_CACHE: kv, DB: d1 }, fetchImpl,
  }));
  ok(out.source === 'jikan' && out.complete === false && out.edges.length === 1
    && out.edges[0].node.isMAL && out.edges[0].node.id === 25777,
    'jikan fallback ' + JSON.stringify(out));
  ok(kv.puts[0]?.opts.expirationTtl === 3600, 'jikan partial KV 1h');
}

// ── 4. All sources fail -> graceful empty, no KV poison
{
  const calls = [];
  const kv = mockKV();
  const fetchImpl = router({
    kitsu: kitsuFetch(new Map(), calls, { fail: true }),
    anizip: async () => resp(500, {}),
    jikan: async () => resp(500, {}),
  }, calls);
  const out = await body(await handleWatchOrder({
    request: req('anilist_id=21&mal_id=21&kitsu_id=12'),
    env: { ANIKO_CACHE: kv, DB: mockD1([]) }, fetchImpl,
  }));
  ok(out.success && out.edges.length === 0 && out.complete === false && out.source === 'none',
    'all-fail graceful ' + JSON.stringify(out));
  ok(kv.puts.length === 0, 'all-fail not cached');
  const out2 = await body(await handleWatchOrder({
    request: req(''), env: {}, fetchImpl: async () => { throw new Error('no fetch'); },
  }));
  ok(out2.edges.length === 0, 'no ids -> empty');
  const out3 = await body(await handleWatchOrder({
    request: req('anilist_id=abc&mal_id=-5'), env: {}, fetchImpl: async () => { throw new Error('no fetch'); },
  }));
  ok(out3.edges.length === 0, 'garbage ids -> empty');
}

// ── 5. KV hit -> zero upstream
{
  const cached = { success: true, complete: true, source: 'kitsu', edges: [
    { relationType: 'SEQUEL', node: { id: 2, idMal: 2, isMAL: false, title: { english: 'B' }, coverImage: { large: 'x' }, format: 'TV', type: 'ANIME' } },
  ] };
  const kv = mockKV({ 'watchorder:v3:al:21': JSON.stringify({ ...cached, cachedAt: Date.now() }) });
  const out = await body(await handleWatchOrder({
    request: req('anilist_id=21'), env: { ANIKO_CACHE: kv },
    fetchImpl: async () => { throw new Error('upstream must not be called'); },
  }));
  ok(out.cached === true && out.edges.length === 1 && !('cachedAt' in out), 'KV fresh hit, cachedAt stripped');
  // Legacy finished body (no cachedAt, 30d-era) and stale >24h finished
  // body must miss so D1/BFS refreshes within a day of a new sequel.
  const fin = { ...cached, edges: [{ ...cached.edges[0], node: { ...cached.edges[0].node, status: 'FINISHED' } }] };
  for (const [label, val] of [['legacy', fin], ['stale24h', { ...fin, cachedAt: Date.now() - 25 * 3600 * 1000 }]]) {
    const kv2 = mockKV({ 'watchorder:v3:al:21': JSON.stringify(val) });
    const out2 = await body(await handleWatchOrder({
      request: req('anilist_id=21'), env: { ANIKO_CACHE: kv2, DB: mockD1([]) },
      fetchImpl: async () => resp(500, {}),
    }));
    ok(out2.cached !== true, 'KV ' + label + ' finished miss');
  }
}

// ── 6. Middle entry via Kitsu TV chain (prequel + sequel expansion)
{
  const calls = [];
  const graph = new Map([
    [50, [{ role: 'sequel', dest: 51, subtype: 'TV', title: 'S2', year: 2021 }]],
    [51, [{ role: 'prequel', dest: 50, subtype: 'TV', title: 'S1', year: 2019 },
          { role: 'sequel', dest: 52, subtype: 'TV', title: 'S3', year: 2023 },
          { role: 'side_story', dest: 53, subtype: 'movie', title: 'Movie', year: 2022 },
          { role: 'spinoff', dest: 54, subtype: 'ONA', title: 'Spin', year: 2022 }]],
    [52, [{ role: 'prequel', dest: 51, subtype: 'TV', title: 'S2', year: 2021 }]],
    [53, [{ role: 'parent_story', dest: 51, subtype: 'TV', title: 'S2', year: 2021 }]],
  ]);
  const fetchImpl = router({ kitsu: kitsuFetch(graph, calls), anizip: anizipFetch(calls) }, calls);
  const out = await body(await handleWatchOrder({
    request: req('kitsu_id=51'), env: { ANIKO_CACHE: mockKV(), DB: mockD1([]) }, fetchImpl,
  }));
  const titles = out.edges.map((e) => e.node.title.english).sort().join(',');
  ok(out.complete && titles === 'Movie,S1,S3,Spin', 'middle kitsu chain ' + titles);
  const chain = buildWatchOrder(
    { id: 10051, title: { english: 'S2' }, format: 'TV', type: 'ANIME', seasonYear: 2021 }, out.edges);
  ok(chain.length === 5 && chain[1].isActive, 'middle chain order ' + chain.map((c) => c.title.english));
}

// ── 7. No bindings at all (KV/D1 absent) still works via Kitsu+ani.zip
{
  const calls = [];
  const graph = new Map([[12, [{ role: 'side_story', dest: 100, subtype: 'movie' }]]]);
  const fetchImpl = router({ kitsu: kitsuFetch(graph, calls), anizip: anizipFetch(calls) }, calls);
  const out = await body(await handleWatchOrder({
    request: req('anilist_id=21'), env: {}, fetchImpl,
  }));
  ok(out.edges.length === 1 && out.edges[0].node.id === 10100, 'no-bindings fail-soft ' + JSON.stringify(out.edges));
}

// ── 8. Frontend hook: server-first, browser BFS only if server empty
{
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  store.set('tenzora_watch_order_v3_21', JSON.stringify({ at: Date.now(), complete: true, edges: [] }));
  const { collectFranchiseEdges, WATCH_ORDER_CACHE_PREFIX } = await import('../src/hooks/useWatchOrder.js');
  ok(WATCH_ORDER_CACHE_PREFIX.includes('_v4_'), 'cache v4 busts v3');
  const anime = { id: '21', anilistId: '21', idMal: null, isMAL: false, isKitsu: true,
    title: { english: 'One Piece' }, format: 'TV', type: 'ANIME', seasonYear: 1999, relations: { edges: [] } };
  const serverEdges = [111, 112].map((id) => ({ relationType: 'SIDE_STORY', node: {
    id, idMal: id, isMAL: false, title: { english: 'M' + id }, coverImage: { large: 'x' },
    format: 'MOVIE', type: 'ANIME', status: 'FINISHED', episodes: 1, seasonYear: 2001,
    startDate: { year: 2001, month: 1, day: 1 } } }));
  const urls = [];
  const r = await collectFranchiseEdges(anime, undefined, {
    sleep: async () => {}, random: () => 0,
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (String(url).startsWith('/api/watch-order')) {
        return resp(200, { success: true, complete: true, source: 'kitsu', edges: serverEdges });
      }
      return resp(403, {});
    },
  });
  ok(urls.length === 1 && urls[0].includes('anilist_id=21'), 'server-first single call ' + urls);
  ok(r.complete && r.source === 'kitsu' && buildWatchOrder(anime, r.edges).length === 3, 'server chain shows');
  // server empty -> browser BFS fallback still runs (AniList 403 -> ani.zip -> Jikan)
  store.clear();
  const urls2 = [];
  const r2 = await collectFranchiseEdges(anime, undefined, {
    sleep: async () => {}, random: () => 0,
    fetchImpl: async (url) => {
      urls2.push(String(url));
      if (String(url).startsWith('/api/watch-order')) return resp(200, { success: true, complete: false, source: 'none', edges: [] });
      if (String(url).includes('graphql.anilist.co')) return resp(403, {});
      if (String(url).includes('api.ani.zip')) return resp(200, { mappings: { mal_id: 21 } });
      if (String(url).includes('api.jikan.moe')) return resp(200, { data: { relations: [
        { relation: 'Side story', entry: [{ mal_id: 111, type: 'anime', name: 'M', images: { jpg: { image_url: 'x' } } }] }] } });
      return resp(500, {});
    },
  });
  ok(buildWatchOrder(anime, r2.edges).length === 2 && urls2.some((u) => u.includes('jikan')),
    'server-empty browser fallback');
}

// ── 9. Middleware: /api/watch-order stays local, other /api proxied
{
  const { onRequest } = await import('../functions/_middleware.js');
  let nextCalled = false;
  const res = await onRequest({
    request: new Request('https://tenzoraonline.cv/api/watch-order?anilist_id=21'),
    env: {},
    next: async () => { nextCalled = true; return new Response('local'); },
  });
  ok(nextCalled && (await res.text()) === 'local', 'middleware watch-order local');
  const res2 = await onRequest({
    request: new Request('https://tenzoraonline.cv/api/some-backend-route'),
    env: {}, // no backend URL configured -> proxy path 503s, proving it proxied
    next: async () => new Response('local'),
  });
  ok(res2.status === 503, 'middleware other /api still proxied');
}


// ── 10. Entry-shape repair: MAL id sent as anilist_id (AoT S2/S3, SDS)
{
  const calls = [];
  const graph = new Map([
    [900, [{ role: 'prequel', dest: 901, subtype: 'TV', year: 2013, title: 'AoT S1' },
           { role: 'sequel', dest: 902, subtype: 'TV', year: 2018, title: 'AoT S3' }]],
    [901, [{ role: 'sequel', dest: 900, subtype: 'TV', year: 2017, title: 'AoT S2' }]],
    [902, [{ role: 'prequel', dest: 900, subtype: 'TV', year: 2017, title: 'AoT S2' }]],
  ]);
  const d1 = mockD1([d1Row(20958, 25777, 900, 'Attack on Titan Season 2'),
                     d1Row(16498, 16498, 901, 'Attack on Titan'),
                     d1Row(99147, 38524, 902, 'Attack on Titan Season 3')]);
  const fetchImpl = router({ kitsu: kitsuFetch(graph, calls), anizip: anizipFetch(calls) }, calls);
  for (const qs of ['anilist_id=25777', 'anilist_id=38524', 'title=' + encodeURIComponent('Attack on Titan Season 2')]) {
    const out = await body(await handleWatchOrder({
      request: req(qs), env: { ANIKO_CACHE: mockKV(), DB: d1 }, fetchImpl,
    }));
    ok(out.edges.length >= 2, 'entry-shape ' + qs + ' edges=' + out.edges.length);
  }
  // Blind reinterpret, no D1 row: kitsu mapping from MAL + Jikan
  const calls2 = [];
  const fetch2 = router({
    kitsu: async (u) => String(u).includes('/mappings')
      ? resp(200, { data: [{ relationships: { item: { data: { type: 'anime', id: '900' } } } }] })
      : kitsuFetch(graph, calls2)(u),
    anizip: anizipFetch(calls2),
  }, calls2);
  const out2 = await body(await handleWatchOrder({
    request: req('anilist_id=23755'), env: { ANIKO_CACHE: mockKV(), DB: mockD1([]) }, fetchImpl: fetch2,
  }));
  ok(out2.edges.length >= 2, 'blind MAL reinterpret edges=' + out2.edges.length);
}

// ── 11. D1-first cache write: KV put only when D1 write fails
{
  const graph = new Map([
    [900, [{ role: 'prequel', dest: 901, subtype: 'TV', year: 2013, title: 'AoT S1' },
           { role: 'sequel', dest: 902, subtype: 'TV', year: 2018, title: 'AoT S3' }]],
    [901, [{ role: 'sequel', dest: 900, subtype: 'TV', year: 2017, title: 'AoT S2' }]],
    [902, [{ role: 'prequel', dest: 900, subtype: 'TV', year: 2017, title: 'AoT S2' }]],
  ]);
  const rows = [d1Row(20958, 25777, 900, 'Attack on Titan Season 2'),
                d1Row(16498, 16498, 901, 'Attack on Titan'),
                d1Row(99147, 38524, 902, 'Attack on Titan Season 3')];
  const withRun = (runImpl) => {
    const base = mockD1(rows);
    const inserts = [];
    return { inserts, prepare(sql) {
      const stmt = base.prepare(sql);
      return { bind(...binds) {
        const bound = stmt.bind(...binds);
        return { ...bound, run: async () => { inserts.push({ sql, binds }); return runImpl(); } };
      } };
    } };
  };
  // D1 write lands -> zero KV writes, edges still served
  {
    const calls = [];
    const kv = mockKV();
    const d1 = withRun(async () => ({ success: true }));
    const out = await body(await handleWatchOrder({
      request: req('anilist_id=20958'), env: { ANIKO_CACHE: kv, DB: d1 },
      fetchImpl: router({ kitsu: kitsuFetch(graph, calls), anizip: anizipFetch(calls) }, calls),
    }));
    ok(out.edges.length >= 2, 'D1-first edges served=' + out.edges.length);
    ok(d1.inserts.some((i) => i.sql.includes('INSERT INTO watch_order_cache')), 'D1 cache insert attempted');
    ok(kv.puts.length === 0, 'D1 write ok -> no KV put, puts=' + kv.puts.length);
  }
  // D1 write throws -> KV fallback put with tiered TTL, edges still served
  {
    const calls = [];
    const kv = mockKV();
    const d1 = withRun(async () => { throw new Error('d1 down'); });
    const out = await body(await handleWatchOrder({
      request: req('anilist_id=20958'), env: { ANIKO_CACHE: kv, DB: d1 },
      fetchImpl: router({ kitsu: kitsuFetch(graph, calls), anizip: anizipFetch(calls) }, calls),
    }));
    ok(out.edges.length >= 2, 'D1-fail fallback edges served=' + out.edges.length);
    ok(kv.puts.length === 1 && kv.puts[0].k === 'watchorder:v3:al:20958',
      'D1 write fail -> one KV fallback put ' + JSON.stringify(kv.puts));
  }
}

console.log(`pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);

// ── 2026-12-29 Antigravity-plan regressions ──
{
  const src = await import('node:fs').then(fs=>fs.readFileSync(new URL('../functions/api/watch-order.js', import.meta.url),'utf8'));
  ok(src.includes("alternative_setting: 'ALTERNATIVE'"), 'alternative_setting mapped');
  ok(!/clauses\.push\('LOWER/.test(src), 'LOWER title not OR-ed with ID clauses');
  const { watchOrderTtl, KV_TTL_FINISHED, KV_TTL_ACTIVE, KV_TTL_PARTIAL } = await import('../functions/api/watch-order.js');
  ok(watchOrderTtl({complete:true,edges:[{node:{status:'FINISHED'}}]})===KV_TTL_FINISHED,'finished 24h TTL');
  ok(watchOrderTtl({complete:true,edges:[{node:{status:'RELEASING'}}]})===KV_TTL_ACTIVE,'releasing 24h TTL');
  ok(watchOrderTtl({complete:true,edges:[]})===KV_TTL_ACTIVE,'genuine single 24h TTL');
  ok(watchOrderTtl({complete:false,edges:[{node:{status:'FINISHED'}}]})===KV_TTL_PARTIAL,'partial 1h TTL');
}
