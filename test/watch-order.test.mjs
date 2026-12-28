import { buildWatchOrder } from '../src/utils/watchOrder.js';
let pass=0, fail=0;
const ok=(c,m)=>{ if(c)pass++; else {fail++; console.log('FAIL',m);} };
const node=(id,year,extra={})=>({id,title:{english:'A'+id},format:'TV',type:'ANIME',status:'FINISHED',episodes:12,seasonYear:year,startDate:{year,month:1,day:1},coverImage:{large:'x'+id},...extra});
const edge=(rel,n)=>({relationType:rel,node:n});

// Demon Slayer-like, opened from middle
const ds=[node(1,2019),node(2,2020,{format:'MOVIE'}),node(3,2021),node(4,2023),node(5,2024),node(6,2026,{status:'NOT_YET_RELEASED',episodes:null})];
let chain=buildWatchOrder(ds[2],[edge('PREQUEL',ds[1]),edge('SEQUEL',ds[3]),edge('PREQUEL',ds[0]),edge('SEQUEL',ds[4]),edge('SEQUEL',ds[5]),edge('CHARACTER',node(99,2020)),edge('OTHER',node(98,2020)),edge('ADAPTATION',node(97,2020,{type:'MANGA'}))]);
ok(chain.map(c=>c.id).join()==='1,2,3,4,5,6','middle A-Z '+chain.map(c=>c.id));
ok(chain[2].isActive && chain[2].order===3,'current mark');
ok(chain[5].isUpcoming,'upcoming');
ok(chain.every((c,i)=>c.order===i+1),'numbering');
// single
ok(buildWatchOrder(ds[0],[]).length===0,'single hidden');
ok(buildWatchOrder(ds[0],[edge('OTHER',ds[1])]).length===0,'noise only hidden');
// duplicates + missing fields
chain=buildWatchOrder(node(1,2019),[edge('SEQUEL',{id:2,title:{romaji:'B'},type:'ANIME'}),edge('SEQUEL',node(2,2020)),edge('SEQUEL',node(2,2020))]);
ok(chain.length===2 && chain[1].episodes===12,'dedupe richest');
// MAL
chain=buildWatchOrder({id:100,idMal:100,isMAL:true,title:{english:'X'},format:'TV',type:'ANIME',seasonYear:2010},[edge('Sequel',{id:101,idMal:101,isMAL:true,title:{english:'Y'},type:'ANIME',format:'TV'})]);
ok(chain.length===2 && chain[0].isActive,'MAL + relation case');
// null/garbage
ok(buildWatchOrder(null,null).length===0,'null');
ok(buildWatchOrder(ds[0],[null,{},edge('SEQUEL',null),edge('SEQUEL',{title:{}})]).length===0,'garbage edges');
// remake/alternative same year
chain=buildWatchOrder(node(1,2000),[edge('ALTERNATIVE',node(2,2020)),edge('SEQUEL',node(3,2001))]);
ok(chain.map(c=>c.id).join()==='1,3,2','alternative by date');

// FUZZ: thousands of synthetic graphs
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
const rels=['PREQUEL','SEQUEL','PARENT','SIDE_STORY','ALTERNATIVE','SPIN_OFF','SUMMARY','OTHER','CHARACTER','ADAPTATION',null,'sequel'];
const fmts=['TV','MOVIE','OVA','ONA','SPECIAL','TV_SHORT','MUSIC',null];
let fuzzFail=0;
for(let iter=0;iter<20000;iter++){
  const n=1+Math.floor(rnd()*30);
  const nodes=Array.from({length:n},(_,i)=>node(i+1,1990+Math.floor(rnd()*40),{
    format:fmts[Math.floor(rnd()*fmts.length)],
    status:rnd()<0.1?'NOT_YET_RELEASED':'FINISHED',
    episodes:rnd()<0.2?null:12,
    coverImage:rnd()<0.2?null:{large:'x'},
    startDate:rnd()<0.2?null:{year:1990+Math.floor(rnd()*40),month:1+Math.floor(rnd()*12),day:1},
  }));
  const cur=nodes[Math.floor(rnd()*n)];
  const edges=[];
  for(let i=0;i<n*2;i++) edges.push(edge(rels[Math.floor(rnd()*rels.length)],nodes[Math.floor(rnd()*n)]));
  // shuffle
  edges.sort(()=>rnd()-0.5);
  let c;
  try{ c=buildWatchOrder(cur,edges); }catch(e){ fuzzFail++; console.log('THROW',iter,e.message); continue; }
  if(c.length===1) fuzzFail++;
  if(c.length>1){
    if(c.filter(x=>x.isActive).length!==1) fuzzFail++;
    if(new Set(c.map(x=>x.id)).size!==c.length) fuzzFail++;
    if(!c.every((x,i)=>x.order===i+1)) fuzzFail++;
    // upcoming never before released dated
    const firstUp=c.findIndex(x=>x.isUpcoming);
    if(firstUp>=0 && c.slice(firstUp).some(x=>!x.isUpcoming)) fuzzFail++;
    // dated released ascending
    const dated=c.filter(x=>!x.isUpcoming&&x.startDate?.year);
    for(let i=1;i<dated.length;i++){
      const a=dated[i-1].startDate,b=dated[i].startDate;
      if(a.year*372+a.month*31+a.day > b.year*372+b.month*31+b.day) { /* same-date tie ok, strictly greater is bug */ fuzzFail++; break; }
    }
  }
}
ok(fuzzFail===0,'fuzz 20000 failures='+fuzzFail);
// huge chain
const big=Array.from({length:500},(_,i)=>node(i+1,1980+Math.floor(i/10)));
chain=buildWatchOrder(big[250],big.filter((_,i)=>i!==250).map(n=>edge('SEQUEL',n)));
ok(chain.length===500 && chain[250].isActive,'huge 500');
// ── Franchise-shape coverage matrix ──────────────────────────────────────
// Every shape must show A-to-Z with current marked; single-entry hidden.
const matrix = [];
const shape = (name, cond, detail = '') => { matrix.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); ok(cond, `shape ${name} ${detail}`); };
const idsOf = (c) => c.map((x) => x.id).join(',');

// tiny (2 entries), opened from sequel
chain = buildWatchOrder(node(2, 2001), [edge('PREQUEL', node(1, 2000))]);
shape('tiny-2', idsOf(chain) === '1,2' && chain[1].isActive, idsOf(chain));
// movie-only sequel
chain = buildWatchOrder(node(1, 2020), [edge('SEQUEL', node(2, 2021, { format: 'MOVIE', episodes: 1 }))]);
shape('movie-only-sequel', idsOf(chain) === '1,2' && chain[1].format === 'MOVIE');
// part-2 / cour splits, same year, month order + movie between seasons
chain = buildWatchOrder(
  node(3, 2022, { startDate: { year: 2022, month: 1, day: 10 } }),
  [edge('PREQUEL', node(1, 2020, { startDate: { year: 2020, month: 12, day: 7 } })),
   edge('SEQUEL', node(4, 2023, { format: 'SPECIAL', startDate: { year: 2023, month: 3, day: 4 } })),
   edge('PREQUEL', node(2, 2021, { format: 'MOVIE', startDate: { year: 2021, month: 7, day: 1 } }))]);
shape('part2-cour+movie-between', idsOf(chain) === '1,2,3,4' && chain[2].isActive, idsOf(chain));
// OVA/special-only relations
chain = buildWatchOrder(node(1, 2013), [
  edge('SIDE_STORY', node(2, 2013, { format: 'OVA', startDate: { year: 2013, month: 12, day: 9 } })),
  edge('SIDE_STORY', node(3, 2014, { format: 'SPECIAL', startDate: { year: 2014, month: 4, day: 9 } }))]);
shape('ova-special-only', idsOf(chain) === '1,2,3', idsOf(chain));
// remake / alternative + spin-off
chain = buildWatchOrder(node(5114, 2009), [
  edge('ALTERNATIVE', node(121, 2003)), edge('SIDE_STORY', node(10249, 2011, { format: 'MOVIE' }))]);
shape('remake-alternative', idsOf(chain) === '121,5114,10249' && chain[1].isActive, idsOf(chain));
// upcoming-only sequel, no date yet
chain = buildWatchOrder(node(1, 2024, { status: 'RELEASING' }), [
  edge('SEQUEL', node(2, null, { status: 'NOT_YET_RELEASED', episodes: null, seasonYear: null, startDate: null }))]);
shape('upcoming-only-sequel', idsOf(chain) === '1,2' && chain[1].isUpcoming, idsOf(chain));
// currently airing + announced dated sequel + prequel movie
chain = buildWatchOrder(node(2, 2025, { status: 'RELEASING' }), [
  edge('PREQUEL', node(1, 2023, { format: 'MOVIE' })),
  edge('SEQUEL', node(3, 2026, { status: 'NOT_YET_RELEASED', episodes: null }))]);
shape('airing+announced-sequel', idsOf(chain) === '1,2,3' && chain[1].isActive, idsOf(chain));
// old classics, seasonYear only (no month/day)
chain = buildWatchOrder(
  { id: 2, title: { romaji: 'Old 2' }, format: 'TV', type: 'ANIME', seasonYear: 1966 },
  [edge('PREQUEL', { id: 1, title: { romaji: 'Old 1' }, format: 'TV', type: 'ANIME', seasonYear: 1963 }),
   edge('SEQUEL', { id: 3, title: { romaji: 'Old 3' }, format: 'MOVIE', type: 'ANIME', seasonYear: 1969 })]);
shape('old-classics', idsOf(chain) === '1,2,3', idsOf(chain));
// single entry correctly hidden; noise-only hidden
shape('single-hidden', buildWatchOrder(node(1, 2016, { format: 'MOVIE' }), []).length === 0);
shape('noise-only-hidden', buildWatchOrder(node(1, 2016), [edge('CHARACTER', node(2, 2016)), edge('ADAPTATION', node(3, 2016, { type: 'MANGA' }))]).length === 0);
// missing-data variants: no cover/date/episodes/format, romaji-only, string id
chain = buildWatchOrder(
  { id: '10', title: { romaji: 'Cur' }, type: 'ANIME' },
  [{ relationType: 'PREQUEL', node: { id: 9, title: { romaji: 'Pre' }, type: 'ANIME' } },
   { relationType: 'SEQUEL', node: { id: '11', title: 'Seq', type: 'ANIME', format: 'movie' } }]);
shape('missing-data+string-ids', chain.length === 3 && chain.find((c) => c.isActive)?.id === '10', idsOf(chain));
// Jikan relation names + formats; MAL+AL duplicate merge
chain = buildWatchOrder(node(1, 2000), [
  { relationType: 'Alternative version', node: node(2, 2001) },
  { relationType: 'Full story', node: node(3, 2002, { format: 'MOVIE' }) },
  { relationType: 'Sequel', node: { ...node(4, 2003), format: 'TV SPECIAL' } },
  { relationType: 'Parent story', node: node(0, 1999) }]);
shape('jikan-names-formats', idsOf(chain) === '0,1,2,3,4' && chain[4].format === 'SPECIAL', idsOf(chain));
chain = buildWatchOrder(node(1, 2000), [
  edge('SEQUEL', { id: 500, idMal: 500, isMAL: true, title: { english: 'S2' }, format: 'TV', type: 'ANIME', seasonYear: 2001, startDate: { year: 2001, month: 1, day: 1 } }),
  edge('SEQUEL', { ...node(2, 2001), idMal: 500 })]);
shape('mal+al-duplicate-merge', chain.length === 2 && chain[1].id === 2 && !chain[1].isMAL, idsOf(chain));

// ── BFS collect: mock AniList ────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};
const { collectFranchiseEdges, WATCH_ORDER_CACHE_PREFIX, BFS_BATCH_SIZE } =
  await import('../src/hooks/useWatchOrder.js');
const noSleep = async () => {};
const OPTS = { sleep: noSleep, random: () => 0 };
const resp = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (h) => headers[h.toLowerCase()] ?? null },
  json: async () => body,
});
function mockAniList(nodes, adj, hooks = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const queries = [];
  const fetchImpl = async (url, opts) => {
    if (String(url).includes('api.jikan.moe')) {
      queries.push({ jikan: String(url) });
      return hooks.jikan ? hooks.jikan(String(url)) : resp(404, {});
    }
    const body = JSON.parse(opts.body);
    queries.push(body.variables);
    if (hooks.onQuery) { const r = hooks.onQuery(body, queries.length); if (r) return r; }
    if (body.variables.idMal != null) {
      const m = nodes.find((n) => n.idMal === body.variables.idMal);
      if (!m) return resp(404, { errors: [{ message: 'Not Found.' }] });
      return resp(200, { data: { Media: { ...m, relations: { edges: adj.get(m.id) || [] } } } });
    }
    const withNested = (e) => ({ ...e, node: { ...e.node, relations: { edges: adj.get(e.node.id) || [] } } });
    const media = body.variables.ids.filter((id) => byId.has(id))
      .map((id) => ({ ...byId.get(id), relations: { edges: (adj.get(id) || []).map(withNested) } }));
    return resp(200, { data: { Page: { media } } });
  };
  return { fetchImpl, queries };
}
// Adapter seed: relations flattened 2 levels (processAniListMedia)
const flattenedSeed = (adj, id) => {
  const out = [...(adj.get(id) || [])];
  for (const e of adj.get(id) || []) out.push(...(adj.get(e.node.id) || []));
  return out;
};
const chainAdj = (nodes) => {
  const adj = new Map(nodes.map((n) => [n.id, []]));
  nodes.forEach((n, i) => {
    if (i > 0) adj.get(n.id).push(edge('PREQUEL', nodes[i - 1]));
    if (i < nodes.length - 1) adj.get(n.id).push(edge('SEQUEL', nodes[i + 1]));
  });
  return adj;
};

// Dragon Ball-scale long linear chain from the middle (regression: round cap)
{
  store.clear();
  const nodes = Array.from({ length: 24 }, (_, i) => node(1000 + i, 1986 + i));
  const adj = chainAdj(nodes);
  const { fetchImpl, queries } = mockAniList(nodes, adj);
  const anime = { ...nodes[17], relations: { edges: flattenedSeed(adj, nodes[17].id) } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  chain = buildWatchOrder(anime, r.edges);
  shape('dragon-ball-24-from-middle', r.complete && chain.length === 24 && chain[17].isActive,
    `len=${chain.length} requests=${r.requests}`);
  ok(queries.every((q) => !q.ids || q.ids.length <= BFS_BATCH_SIZE), 'batch size cap');
}
// One Piece-scale: 120 entries, hub main entry with 60 direct relations
{
  store.clear();
  const nodes = Array.from({ length: 120 }, (_, i) =>
    node(2000 + i, 1999 + Math.floor(i / 5), { format: i % 4 === 3 ? 'MOVIE' : i % 4 === 2 ? 'SPECIAL' : 'TV', startDate: { year: 1999 + Math.floor(i / 5), month: (i % 12) + 1, day: 1 } }));
  const adj = chainAdj(nodes);
  for (let i = 2; i < 120; i += 2) { // hub: main entry directly relates to ~60 entries
    adj.get(2000).push(edge('SIDE_STORY', nodes[i]));
    adj.get(nodes[i].id).push(edge('PARENT', nodes[0]));
  }
  const { fetchImpl, queries } = mockAniList(nodes, adj);
  const anime = { ...nodes[0], relations: { edges: flattenedSeed(adj, 2000) } }; // adapter-flattened seed
  const progressLens = [];
  const r = await collectFranchiseEdges(anime, undefined, {
    ...OPTS, fetchImpl,
    onProgress: (edges) => progressLens.push(buildWatchOrder(anime, edges).length),
  });
  chain = buildWatchOrder(anime, r.edges);
  shape('one-piece-scale-120', r.complete && chain.length === 120 && chain[0].isActive,
    `len=${chain.length} requests=${r.requests} batches=${queries.length}`);
  ok(queries.every((q) => q.ids.length <= BFS_BATCH_SIZE), 'OP batch cap 12');
  ok(r.requests === Math.ceil(120 / BFS_BATCH_SIZE), 'OP requests = ceil(120/12)=' + r.requests);
  ok(progressLens.length >= 5 && progressLens.every((v, i) => i === 0 || v >= progressLens[i - 1]),
    'OP progressive non-decreasing ' + progressLens.join(','));
  // second visit: complete cache, zero network
  const r2 = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  shape('one-piece-cache-hit', r2.fromCache && r2.requests === 0 && buildWatchOrder(anime, r2.edges).length === 120);
}
// Attack on Titan parts/cours + OVA + compilation movie, opened from Final P2
{
  store.clear();
  const aot = [
    node(16498, 2013, { startDate: { year: 2013, month: 4, day: 7 } }),
    node(18397, 2013, { format: 'OVA', startDate: { year: 2013, month: 12, day: 9 } }),
    node(26707, 2014, { format: 'MOVIE', startDate: { year: 2014, month: 11, day: 22 } }),
    node(20958, 2017, { startDate: { year: 2017, month: 4, day: 1 } }),
    node(99147, 2018, { startDate: { year: 2018, month: 7, day: 23 } }),
    node(104578, 2019, { startDate: { year: 2019, month: 4, day: 29 } }),
    node(110277, 2020, { startDate: { year: 2020, month: 12, day: 7 } }),
    node(131681, 2022, { startDate: { year: 2022, month: 1, day: 10 } }),
    node(146953, 2023, { format: 'SPECIAL', startDate: { year: 2023, month: 3, day: 4 } }),
    node(156847, 2023, { format: 'SPECIAL', startDate: { year: 2023, month: 11, day: 5 } }),
  ];
  const adj = chainAdj(aot);
  const { fetchImpl } = mockAniList(aot, adj);
  const anime = { ...aot[7], relations: { edges: [] } }; // Kitsu-style: no relations at all
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  chain = buildWatchOrder(anime, r.edges);
  shape('aot-parts-cours-no-seed-relations',
    idsOf(chain) === aot.map((n) => n.id).join(',') && chain[7].isActive, idsOf(chain));
}
// Frontier > 50: no dropped ids (80 seed leaves, each with its own sequel)
{
  store.clear();
  const nodes = [node(1, 2000)];
  const adj = new Map([[1, []]]);
  for (let i = 0; i < 80; i++) {
    const leaf = node(100 + i, 2001), leaf2 = node(300 + i, 2002);
    nodes.push(leaf, leaf2);
    adj.set(leaf.id, [edge('SEQUEL', leaf2)]); adj.set(leaf2.id, [edge('PREQUEL', leaf)]);
    adj.get(1).push(edge('SIDE_STORY', leaf));
  }
  const { fetchImpl, queries } = mockAniList(nodes, adj);
  const anime = { ...nodes[0], relations: { edges: adj.get(1) } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  chain = buildWatchOrder(anime, r.edges);
  shape('frontier-80-no-drop', r.complete && chain.length === 161, `len=${chain.length} requests=${r.requests}`);
  ok(queries.every((q) => q.ids.length <= BFS_BATCH_SIZE), 'frontier batch cap');
}
// 429 mid-BFS with Retry-After, then success
{
  store.clear();
  const nodes = Array.from({ length: 30 }, (_, i) => node(4000 + i, 2000 + i));
  const adj = chainAdj(nodes);
  let calls = 0; const sleeps = [];
  const { fetchImpl } = mockAniList(nodes, adj, {
    onQuery: () => (++calls === 2 ? resp(429, {}, { 'retry-after': '2' }) : null),
  });
  const anime = { ...nodes[0], relations: { edges: adj.get(4000) } };
  const r = await collectFranchiseEdges(anime, undefined, {
    fetchImpl, random: () => 0, sleep: async (ms) => { sleeps.push(ms); },
  });
  shape('429-mid-bfs-retry-after', r.complete && buildWatchOrder(anime, r.edges).length === 30 && sleeps.some((ms) => ms >= 2000),
    `sleeps=${sleeps.join(',')}`);
}
// Permanent failure mid-BFS: partial chain kept, progress shown, partial cache only
{
  store.clear();
  const nodes = Array.from({ length: 36 }, (_, i) => node(5000 + i, 2000 + i));
  const adj = chainAdj(nodes);
  const { fetchImpl } = mockAniList(nodes, adj, {
    onQuery: (body) => (body.variables.ids?.includes(5020) ? resp(500, {}) : null),
  });
  const anime = { ...nodes[0], relations: { edges: adj.get(5000) } };
  const progressLens = [];
  const r = await collectFranchiseEdges(anime, undefined, {
    ...OPTS, fetchImpl,
    onProgress: (edges) => progressLens.push(buildWatchOrder(anime, edges).length),
  });
  chain = buildWatchOrder(anime, r.edges);
  shape('permanent-failure-partial-kept', !r.complete && chain.length >= 12 && chain[0].isActive,
    `len=${chain.length} failed=${r.failedIds.length}`);
  ok(progressLens.length >= 2 && Math.max(...progressLens) === chain.length, 'partial progress callback');
  const rec = JSON.parse(store.get(WATCH_ORDER_CACHE_PREFIX + '5000'));
  ok(rec && rec.complete === false, 'partial result cached as partial (1h TTL)');
  // age partial cache past 1h -> refetch happens
  rec.at = Date.now() - 2 * 60 * 60 * 1000;
  store.set(WATCH_ORDER_CACHE_PREFIX + '5000', JSON.stringify(rec));
  let calls = 0;
  const r2 = await collectFranchiseEdges(anime, undefined, {
    ...OPTS, fetchImpl: async (...a) => { calls++; return fetchImpl(...a); },
  });
  ok(calls > 0 && !r2.fromCache, 'stale partial cache refetched');
}
// HTTP 400 complexity: batch splits until it fits
{
  store.clear();
  const nodes = Array.from({ length: 20 }, (_, i) => node(6000 + i, 2000 + i));
  const adj = chainAdj(nodes);
  const { fetchImpl } = mockAniList(nodes, adj, {
    onQuery: (body) => (body.variables.ids?.length > 4 ? resp(400, { errors: [{ message: 'complexity' }] }) : null),
  });
  const anime = { ...nodes[0], relations: { edges: adj.get(6000) } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  shape('400-batch-split', r.complete && buildWatchOrder(anime, r.edges).length === 20, `requests=${r.requests}`);
}
// Empty-cache poisoning regression: v2 poison ignored; empty never hides seed
{
  store.clear();
  store.set('tenzora_watch_order_v2_7000', JSON.stringify({ at: Date.now(), edges: [] }));
  const nodes = [node(7000, 2000), node(7001, 2001), node(7002, 2002)];
  const adj = chainAdj(nodes);
  const { fetchImpl } = mockAniList(nodes, adj);
  const anime = { ...nodes[0], relations: { edges: adj.get(7000) } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  shape('v2-poisoned-cache-ignored', buildWatchOrder(anime, r.edges).length === 3);
  // genuinely single: complete-but-empty cached ≤1h, later seed sequel still shows
  store.clear();
  const single = { ...node(7100, 2016, { format: 'MOVIE' }), relations: { edges: [] } };
  const m1 = mockAniList([single], new Map([[7100, []]]));
  const rs = await collectFranchiseEdges(single, undefined, { ...OPTS, fetchImpl: m1.fetchImpl });
  const rec = JSON.parse(store.get(WATCH_ORDER_CACHE_PREFIX + '7100') || 'null');
  ok(rs.complete && rs.edges.length === 0 && rec && rec.complete === false, 'empty complete -> partial-TTL cache only');
  const withSequel = { ...single, relations: { edges: [edge('SEQUEL', node(7101, 2017))] } };
  const m2 = mockAniList([single, node(7101, 2017)], chainAdj([single, node(7101, 2017)]));
  const rs2 = await collectFranchiseEdges(withSequel, undefined, { ...OPTS, fetchImpl: m2.fetchImpl });
  shape('empty-cache-never-hides-seed', buildWatchOrder(withSequel, rs2.edges).length === 2);
  // incomplete + nothing collected: no cache at all
  store.clear();
  const down = async () => resp(500, {});
  const rd = await collectFranchiseEdges({ ...node(7200, 2000), relations: { edges: [] } },
    undefined, { ...OPTS, fetchImpl: down });
  ok(!rd.complete && rd.edges.length === 0 && !store.has(WATCH_ORDER_CACHE_PREFIX + '7200'),
    'incomplete empty not cached, no throw');
}
// Cached chain + fresh seed sequel: merged and refreshed
{
  store.clear();
  const nodes = [node(8000, 2000), node(8001, 2001)];
  const adj = chainAdj(nodes);
  store.set(WATCH_ORDER_CACHE_PREFIX + '8000', JSON.stringify({
    at: Date.now(), complete: true, edges: [edge('SEQUEL', nodes[1])],
  }));
  const anime = { ...nodes[0], relations: { edges: [edge('SEQUEL', nodes[1]), edge('SEQUEL', node(8002, 2002))] } };
  const all = [...nodes, node(8002, 2002)];
  const { fetchImpl, queries } = mockAniList(all, chainAdj(all));
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  shape('cache-merged-with-seed+refresh', queries.length > 0 && buildWatchOrder(anime, r.edges).length === 3);
  const r2 = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  ok(r2.fromCache && r2.requests === 0, 'refreshed cache then hits');
}
// MAL-id entry: resolves via AniList idMal, full chain, current marked
{
  store.clear();
  const nodes = Array.from({ length: 5 }, (_, i) => ({ ...node(9000 + i, 2010 + i), idMal: 9500 + i }));
  const adj = chainAdj(nodes);
  const { fetchImpl } = mockAniList(nodes, adj);
  const anime = { id: 9502, idMal: 9502, isMAL: true, title: { english: 'MAL mid' }, format: 'TV', type: 'ANIME', seasonYear: 2012, relations: { edges: [] } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  chain = buildWatchOrder(anime, r.edges);
  shape('mal-entry-resolved', r.complete && chain.length === 5 && chain[2].isActive, idsOf(chain));
  // string-id AniList entry
  store.clear();
  const anime2 = { ...nodes[0], id: '9000', relations: { edges: [] } };
  const r2 = await collectFranchiseEdges(anime2, undefined, { ...OPTS, fetchImpl });
  shape('string-id-entry', buildWatchOrder(anime2, r2.edges).length === 5);
}
// Jikan fallback: AniList down, empty seed, MAL id known -> 1 Jikan request
{
  store.clear();
  let jikanCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('api.jikan.moe')) {
      jikanCalls++;
      return resp(200, { data: { relations: [
        { relation: 'Sequel', entry: [{ mal_id: 21, type: 'anime', name: 'Sequel Movie', images: { jpg: { image_url: 'x' } } }] },
        { relation: 'Adaptation', entry: [{ mal_id: 99, type: 'manga', name: 'Manga' }] },
      ] } });
    }
    return resp(500, {});
  };
  const anime = { id: 20, idMal: 20, isMAL: true, title: { english: 'X' }, format: 'TV', type: 'ANIME', seasonYear: 2000, relations: { edges: [] } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
  chain = buildWatchOrder(anime, r.edges);
  shape('jikan-fallback-1-request', jikanCalls === 1 && !r.complete && chain.length === 2 && chain[0].isActive,
    `len=${chain.length}`);
}
// Caps: maxNodes / request budget -> truncated partial, never throws
{
  store.clear();
  const nodes = Array.from({ length: 60 }, (_, i) => node(10000 + i, 2000 + i));
  const adj = chainAdj(nodes);
  const { fetchImpl } = mockAniList(nodes, adj);
  const anime = { ...nodes[0], relations: { edges: adj.get(10000) } };
  const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl, maxNodes: 20 });
  shape('node-cap-truncated-partial', r.truncated && !r.complete && buildWatchOrder(anime, r.edges).length >= 20);
  store.clear();
  const r2 = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl, maxRequests: 2 });
  shape('request-budget-partial', !r2.complete && r2.requests <= 2 && buildWatchOrder(anime, r2.edges).length >= 2);
}
// BFS fuzz: random graphs, chain == reachable set, bounded requests
{
  let fseed = 7; const frnd = () => { fseed = (fseed * 1103515245 + 12345) % 2147483648; return fseed / 2147483648; };
  let bfsFuzzFail = 0;
  for (let iter = 0; iter < 300; iter++) {
    store.clear();
    const n = 2 + Math.floor(frnd() * 60);
    const base = 20000 + iter * 100;
    const nodes = Array.from({ length: n }, (_, i) => node(base + i, 1990 + i));
    const adj = new Map(nodes.map((x) => [x.id, []]));
    const rels = ['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE'];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i !== j && frnd() < 3 / n) adj.get(nodes[i].id).push(edge(rels[Math.floor(frnd() * rels.length)], nodes[j]));
    }
    const cur = nodes[Math.floor(frnd() * n)];
    // reachable via relevant edges (undirected traversal as BFS follows edges)
    const reach = new Set([cur.id]); const stack = [cur.id];
    while (stack.length) { const id = stack.pop(); for (const e of adj.get(id)) if (!reach.has(e.node.id)) { reach.add(e.node.id); stack.push(e.node.id); } }
    const { fetchImpl } = mockAniList(nodes, adj);
    const anime = { ...cur, relations: { edges: adj.get(cur.id) } };
    const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
    const c = buildWatchOrder(anime, r.edges);
    const expectLen = reach.size >= 2 ? reach.size : 0;
    if (!r.complete || c.length !== expectLen) bfsFuzzFail++;
    if (c.length && c.filter((x) => x.isActive).length !== 1) bfsFuzzFail++;
    if (r.requests > n) bfsFuzzFail++; // each node fetched at most once; chain tails are sequential
  }
  shape('bfs-fuzz-300-random-graphs', bfsFuzzFail === 0, `failures=${bfsFuzzFail}`);
}

// ── Live repro 2026-12-28: /watch/21, /watch/21175, /watch/16498 ──
// AniList-route ids, metadata winner Kitsu (relations empty, idMal
// null, string route id), AniList BFS blocked (403 from viewer IP).
// Chain must still appear via ani.zip MAL resolve + Jikan fallback.
{
  const cases = [
    { route: '21', mal: 21, name: 'One Piece', rels: [['Side story', 111], ['Side story', 112], ['Alternative version', 113]] },
    { route: '21175', mal: 30694, name: 'Dragon Ball Super', rels: [['Prequel', 813], ['Sequel', 33916], ['Side story', 13109]] },
    { route: '16498', mal: 16498, name: 'Attack on Titan', rels: [['Sequel', 25777], ['Side story', 18397]] },
  ];
  for (const c of cases) {
    store.clear();
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      if (String(url).includes('graphql.anilist.co')) return resp(403, {});
      if (String(url).includes('api.ani.zip')) return resp(200, { mappings: { mal_id: c.mal } });
      if (String(url).includes('api.jikan.moe')) return resp(200, { data: { relations: c.rels.map(([relation, mal_id]) => ({ relation, entry: [{ mal_id, type: 'anime', name: 'E' + mal_id, images: { jpg: { image_url: 'x' } } }] })) } });
      return resp(500, {});
    };
    const anime = { id: c.route, idMal: null, isMAL: false, anilistId: c.route, isKitsu: true,
      title: { english: c.name }, format: 'TV', type: 'ANIME', seasonYear: 2000, relations: { edges: [] } };
    const r = await collectFranchiseEdges(anime, undefined, { ...OPTS, fetchImpl });
    chain = buildWatchOrder(anime, r.edges);
    shape(`live-repro-kitsu-anilist403-${c.route}`,
      chain.length === c.rels.length + 1 && chain.some((x) => x.isActive)
      && urls.some((u) => u.includes('api.ani.zip')) && urls.some((u) => u.includes(`api.jikan.moe/v4/anime/${c.mal}/full`)),
      `len=${chain.length} urls=${urls.length}`);
  }
  // Kitsu shape WITH idMal preserved (adapter fix): no ani.zip needed
  store.clear();
  const urls2 = [];
  const fetchImpl2 = async (url) => {
    urls2.push(String(url));
    if (String(url).includes('graphql.anilist.co')) return resp(403, {});
    if (String(url).includes('api.jikan.moe')) return resp(200, { data: { relations: [{ relation: 'Sequel', entry: [{ mal_id: 25777, type: 'anime', name: 'S2', images: { jpg: { image_url: 'x' } } }] }] } });
    return resp(500, {});
  };
  const anime2 = { id: '16498', idMal: 16498, isMAL: false, anilistId: '16498', isKitsu: true,
    title: { english: 'AoT' }, format: 'TV', type: 'ANIME', seasonYear: 2013, relations: { edges: [] } };
  const r2 = await collectFranchiseEdges(anime2, undefined, { ...OPTS, fetchImpl: fetchImpl2 });
  shape('kitsu-idmal-preserved-no-anizip',
    buildWatchOrder(anime2, r2.edges).length === 2 && !urls2.some((u) => u.includes('ani.zip')));
  // Cached empty (partial, fresh) must not hide Jikan fallback chain
  store.clear();
  store.set('tenzora_watch_order_v3_21', JSON.stringify({ at: Date.now(), complete: false, edges: [] }));
  const fetchImpl3 = async (url) => {
    if (String(url).includes('graphql.anilist.co')) return resp(403, {});
    if (String(url).includes('api.ani.zip')) return resp(200, { mappings: { mal_id: 21 } });
    if (String(url).includes('api.jikan.moe')) return resp(200, { data: { relations: [{ relation: 'Side story', entry: [{ mal_id: 111, type: 'anime', name: 'M', images: { jpg: { image_url: 'x' } } }] }] } });
    return resp(500, {});
  };
  const anime3 = { id: '21', idMal: null, isMAL: false, anilistId: '21', isKitsu: true,
    title: { english: 'One Piece' }, format: 'TV', type: 'ANIME', seasonYear: 1999, relations: { edges: [] } };
  const r3 = await collectFranchiseEdges(anime3, undefined, { ...OPTS, fetchImpl: fetchImpl3 });
  shape('cached-empty-does-not-hide-fallback', buildWatchOrder(anime3, r3.edges).length === 2);
}


console.log('\nCoverage matrix:');
matrix.forEach((m) => console.log('  ' + m));
console.log(`pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
