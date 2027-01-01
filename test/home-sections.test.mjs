import { test } from 'node:test';
import assert from 'node:assert';
import { SECTIONS, SCHEDULE_QUERY, parseScheduleParams, mapJikanSchedule, fetchUpstream, refreshSection, onRequestGet } from '../functions/api/home-sections.js';

const media = [{ id: 1, isAdult: false, genres: ['Action'], title: { romaji: 'A' } }];
const okAniList = async () => ({ ok: true, json: async () => ({ data: { Page: { media, pageInfo: { total: 1 } } } }) });
const fail429 = async () => ({ ok: false, status: 429, json: async () => ({}) });
const emptyAniList = async () => ({ ok: true, json: async () => ({ data: { Page: { media: [] } } }) });
const okJikan = async () => ({ ok: true, json: async () => ({ data: [{ mal_id: 5, title: 'B', genres: [] }] }) });

function kv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return { store, get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) };
}
const req = s => new Request(`https://x/api/home-sections?section=${s}`);

test('all ten sections defined with TTLs', () => {
  assert.deepEqual(Object.keys(SECTIONS).sort(), ['completed', 'most-viewed-day', 'most-viewed-month', 'most-viewed-week', 'new', 'popular', 'schedule', 'top-movies', 'trending', 'upcoming']);
  for (const v of Object.values(SECTIONS)) assert.ok(v.ttl > 0);
});

test('AniList success used directly', async () => {
  const r = await fetchUpstream(SECTIONS.trending, okAniList);
  assert.equal(r.media[0].id, 1);
});

test('AniList 429 falls back to Jikan', async () => {
  let n = 0;
  const f = async (...a) => (++n === 1 ? fail429(...a) : okJikan(...a));
  const r = await fetchUpstream(SECTIONS.popular, f);
  assert.equal(r.media[0].id, 5);
  assert.equal(r.media[0].isMAL, true);
});

test('empty AniList never accepted, Jikan fallback', async () => {
  let n = 0;
  const f = async (...a) => (++n === 1 ? emptyAniList(...a) : okJikan(...a));
  assert.equal((await fetchUpstream(SECTIONS.new, f)).media.length, 1);
});

test('both upstream fail => null', async () => {
  assert.equal(await fetchUpstream(SECTIONS.trending, fail429), null);
});

test('refresh failure does not overwrite last-good KV', async () => {
  const good = JSON.stringify({ fetchedAt: 1, media, pageInfo: { total: 1 } });
  const env = { ANIKO_CACHE: kv({ 'home:v1:trending': good }) };
  // refreshSection uses global fetch; stub it
  const orig = globalThis.fetch;
  globalThis.fetch = fail429;
  try { assert.equal(await refreshSection(env, 'trending'), null); }
  finally { globalThis.fetch = orig; }
  assert.equal(env.ANIKO_CACHE.store.get('home:v1:trending'), good);
});

test('fresh KV served without upstream', async () => {
  const env = { ANIKO_CACHE: kv({ 'home:v1:popular': JSON.stringify({ fetchedAt: Date.now(), media, pageInfo: { total: 1 } }) }) };
  const res = await onRequestGet({ request: req('popular'), env, waitUntil: () => {} });
  const body = await res.json();
  assert.equal(body.cached, 'fresh');
  assert.equal(body.media.length, 1);
});

test('stale KV served immediately + background refresh queued', async () => {
  const env = { ANIKO_CACHE: kv({ 'home:v1:trending': JSON.stringify({ fetchedAt: Date.now() - 3600e3, media, pageInfo: { total: 1 } }) }) };
  const orig = globalThis.fetch; globalThis.fetch = fail429;
  let queued = null;
  const res = await onRequestGet({ request: req('trending'), env, waitUntil: p => { queued = p; } });
  const body = await res.json();
  assert.equal(body.cached, 'stale');
  assert.equal(body.media.length, 1);
  assert.ok(queued instanceof Promise);
  await queued.catch(() => {}); globalThis.fetch = orig;
});

test('unknown section => empty fail-soft', async () => {
  const res = await onRequestGet({ request: req('nope'), env: {}, waitUntil: () => {} });
  assert.deepEqual((await res.json()).media, []);
});

import { onRequestPost } from '../functions/api/home-sections.js';
const postReq = (s, body) => new Request(`https://x/api/home-sections?section=${s}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

test('client seed fills empty KV, then GET serves it', async () => {
  const env = { ANIKO_CACHE: kv() };
  const r = await onRequestPost({ request: postReq('trending', { media }), env });
  assert.equal((await r.json()).seeded, true);
  const g = await onRequestGet({ request: req('trending'), env, waitUntil: () => {} });
  assert.equal((await g.json()).media.length, 1);
});

test('seed rejected when KV fresh (anti-churn) and when empty', async () => {
  const env = { ANIKO_CACHE: kv({ 'home:v1:trending': JSON.stringify({ fetchedAt: Date.now(), media }) }) };
  assert.equal((await (await onRequestPost({ request: postReq('trending', { media }), env })).json()).seeded, false);
  const env2 = { ANIKO_CACHE: kv() };
  assert.equal((await (await onRequestPost({ request: postReq('trending', { media: [] }), env: env2 })).json()).success, false);
});


// --- Most Viewed + Schedule coverage (2026-12-29) ---
const nowS = Math.floor(Date.now() / 1000);
const dayStart = nowS - (nowS % 86400);
const entries = [{ id: 9, airingAt: dayStart + 3600, episode: 3, media: { id: 42, isAdult: false, title: { romaji: 'S' } } }];
const schedReq = () => new Request(`https://x/api/home-sections?section=schedule&start=${dayStart}&end=${dayStart + 86400}`);
const okSchedule = async () => ({ ok: true, json: async () => ({ data: { Page: { airingSchedules: entries, pageInfo: { total: 1 } } } }) });

test('most-viewed sections fetch AniList only, never shared Jikan list', async () => {
  for (const n of ['most-viewed-day', 'most-viewed-week', 'most-viewed-month']) {
    assert.equal(SECTIONS[n].jikan, null);
    assert.equal((await fetchUpstream(SECTIONS[n], okAniList)).media[0].id, 1);
    // AniList 429 must NOT fall back to the identical Jikan top/airing
    // list for every tab (that seeded Day=Week=Month into KV).
    let c = 0; const f = async (...a) => (++c === 1 ? fail429(...a) : okJikan(...a));
    assert.equal(await fetchUpstream(SECTIONS[n], f), null);
    assert.equal(c, 1, 'Jikan not even called for most-viewed');
  }
});

test('schedule upstream success, 429/empty => Jikan fallback, all fail => null', async () => {
  const r = await fetchUpstream(SECTIONS.schedule, okSchedule, { start: dayStart, end: dayStart + 86400 });
  assert.equal(r.entries[0].media.id, 42);
  const jikanSched = async () => ({ ok: true, json: async () => ({ data: [{ mal_id: 77, title: 'J', genres: [], broadcast: { time: '23:00' }, images: { jpg: { large_image_url: 'x' } } }] }) });
  let c = 0; const f = async (...a) => (++c === 1 ? fail429(...a) : jikanSched(...a));
  const r2 = await fetchUpstream(SECTIONS.schedule, f, { start: dayStart, end: dayStart + 86400 });
  assert.equal(r2.entries[0].media.id, 77);
  assert.ok(r2.entries[0].airingAt >= dayStart && r2.entries[0].airingAt < dayStart + 86400);
  assert.equal(await fetchUpstream(SECTIONS.schedule, fail429, { start: dayStart, end: dayStart + 86400 }), null);
});

test('schedule query has bannerImage, window allows +21 days', () => {
  assert.ok(SCHEDULE_QUERY.includes('bannerImage'));
  const start = Math.floor(Date.now() / 1000) + 17 * 86400;
  assert.ok(parseScheduleParams(new URL(`https://x/?start=${start}&end=${start + 86400}`)));
  const far = Math.floor(Date.now() / 1000) + 40 * 86400;
  assert.equal(parseScheduleParams(new URL(`https://x/?start=${far}&end=${far + 86400}`)), null);
  const mapped = mapJikanSchedule([{ mal_id: 1, title: 'A', broadcast: { time: '01:00' } }], { start: dayStart, end: dayStart + 86400 });
  assert.equal(mapped[0].airingAt, dayStart + 22 * 3600); // 01:00 JST = 22:00 Dhaka prev offset in window
});

test('schedule seed fills KV per-day, GET serves, stale served on upstream fail', async () => {
  const env = { ANIKO_CACHE: kv() };
  const post = new Request(`https://x/api/home-sections?section=schedule&start=${dayStart}&end=${dayStart + 86400}`,
    { method: 'POST', body: JSON.stringify({ entries }), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await (await onRequestPost({ request: post, env })).json()).seeded, true);
  const g = await (await onRequestGet({ request: schedReq(), env, waitUntil: () => {} })).json();
  assert.equal(g.entries.length, 1); assert.equal(g.cached, 'fresh');
  // make stale, upstream 429: last-good still served
  const key = `home:v1:schedule:${dayStart}`;
  const blob = JSON.parse(env.ANIKO_CACHE.store.get(key)); blob.fetchedAt = Date.now() - 3600e3;
  env.ANIKO_CACHE.store.set(key, JSON.stringify(blob));
  const orig = globalThis.fetch; globalThis.fetch = fail429;
  let queued; const g2 = await (await onRequestGet({ request: schedReq(), env, waitUntil: p => { queued = p; } })).json();
  await queued.catch(() => {}); globalThis.fetch = orig;
  assert.equal(g2.cached, 'stale'); assert.equal(g2.entries.length, 1);
  assert.equal(JSON.parse(env.ANIKO_CACHE.store.get(key)).entries.length, 1);
});

test('schedule rejects bad window and out-of-window seed entries', async () => {
  const env = { ANIKO_CACHE: kv() };
  const bad = await onRequestGet({ request: new Request('https://x/api/home-sections?section=schedule&start=1&end=9999999999'), env, waitUntil: () => {} });
  assert.deepEqual((await bad.json()).entries, []);
  const post = new Request(`https://x/api/home-sections?section=schedule&start=${dayStart}&end=${dayStart + 86400}`,
    { method: 'POST', body: JSON.stringify({ entries: [{ id: 1, airingAt: dayStart - 5000, episode: 1, media: { id: 7, isAdult: false } }] }), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await (await onRequestPost({ request: post, env })).json()).success, false);
});

test('most-viewed KV miss is a miss, never shared trending list', async () => {
  const env = { ANIKO_CACHE: kv({ 'home:v1:trending': JSON.stringify({ fetchedAt: Date.now(), media: [{ id: 1, title: { romaji: 'X' } }] }) }) };
  const orig = globalThis.fetch; globalThis.fetch = fail429;
  const res = await onRequestGet({ request: req('most-viewed-week'), env, waitUntil: p => p.catch(() => {}) });
  const body = await res.json();
  globalThis.fetch = orig;
  assert.equal(body.cached, 'miss');
  assert.equal(body.media.length, 0);
  assert.ok(!('season' in SECTIONS['most-viewed-week'].variables()));
  assert.ok(SECTIONS['most-viewed-month'].variables().startDate_greater > 20000000);
  // Week must be trending, never score-sorted (Hunter x Hunter #1 bug).
  assert.deepEqual(SECTIONS['most-viewed-week'].variables().sort, ['TRENDING_DESC', 'POPULARITY_DESC']);
  assert.deepEqual(SECTIONS['most-viewed-day'].variables().sort, ['TRENDING_DESC']);
  assert.deepEqual(SECTIONS['most-viewed-month'].variables().sort, ['POPULARITY_DESC']);
});

test('most-viewed tabs stay distinct: stale KV served, Jikan never seeded, no placeholder list', async () => {
  const { readFile } = await import('node:fs/promises');
  const api = await readFile(new URL('../src/services/api.js', import.meta.url), 'utf8');
  const mv = api.slice(api.indexOf('export async function getMostViewedAnime'));
  assert.ok(!mv.includes('seedHomeSection(kvName, jikanRes)'), 'shared Jikan list must not poison per-tab KV');
  assert.ok(mv.includes("s.cached !== 'fallback'"), 'stale distinct KV served, shared trending fallback rejected');
  assert.ok(mv.includes('bypopularity') && mv.includes('favorite'), 'Jikan last-resort filter distinct per tab');
  const three = await readFile(new URL('../src/components/home/ThreeColumnSection.jsx', import.meta.url), 'utf8');
  assert.ok(!three.includes('placeholderData'), 'previous tab list must not stay on screen');
  assert.ok(three.includes('queryKey: ["mostViewed", activeTab]'));
});

test('rolling schedule: new far date derives from previous week, KV-cached, real seed replaces', async () => {
  const { deriveScheduleEntries } = await import('../functions/api/home-sections.js');
  const start = dayStart + 17 * 86400, end = start + 86400;
  const prevEntries = [{ id: 9, airingAt: start - 7 * 86400 + 3600, episode: 3, media: { id: 42, isAdult: false, title: { romaji: 'S' } } }];
  const derived = deriveScheduleEntries(prevEntries, { start, end });
  assert.equal(derived[0].airingAt, start + 3600); assert.equal(derived[0].episode, 4);
  const env = { ANIKO_CACHE: kv({ [`home:v1:schedule:${start - 7 * 86400}`]: JSON.stringify({ fetchedAt: Date.now(), entries: prevEntries }) }) };
  const orig = globalThis.fetch; globalThis.fetch = fail429;
  const g = await (await onRequestGet({ request: new Request(`https://x/api/home-sections?section=schedule&start=${start}&end=${end}`), env, waitUntil: p => p.catch(() => {}) })).json();
  globalThis.fetch = orig;
  assert.equal(g.cached, 'derived'); assert.equal(g.entries.length, 1); assert.equal(g.entries[0].episode, 4);
  assert.ok(env.ANIKO_CACHE.store.has(`home:v1:schedule:${start}`), 'derived seeded into KV for fast load');
  // real client-seed replaces derived immediately
  const real = [{ id: 10, airingAt: start + 7200, episode: 4, media: { id: 43, isAdult: false, title: { romaji: 'R' } } }];
  const post = new Request(`https://x/api/home-sections?section=schedule&start=${start}&end=${end}`,
    { method: 'POST', body: JSON.stringify({ entries: real }), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await (await onRequestPost({ request: post, env })).json()).seeded, true);
  const g2 = await (await onRequestGet({ request: new Request(`https://x/api/home-sections?section=schedule&start=${start}&end=${end}`), env, waitUntil: () => {} })).json();
  assert.equal(g2.cached, 'fresh'); assert.equal(g2.entries[0].media.id, 43);
  // window now +35d so 30th/31st can seed ahead; +40d rejected
  const s30 = Math.floor(Date.now() / 1000) + 30 * 86400;
  assert.ok(parseScheduleParams(new URL(`https://x/?start=${s30}&end=${s30 + 86400}`)));
  const s40 = Math.floor(Date.now() / 1000) + 40 * 86400;
  assert.equal(parseScheduleParams(new URL(`https://x/?start=${s40}&end=${s40 + 86400}`)), null);
});

test('cleanMedia/cleanSchedule dedupe by id', async () => {
  const { cleanMedia, cleanSchedule } = await import('../functions/api/home-sections.js');
  assert.deepEqual(cleanMedia([{ id: 1 }, { id: 1 }, { id: 2 }]).map(a => a.id), [1, 2]);
  const e = { id: 1, airingAt: 100, episode: 3, media: { id: 7 } };
  assert.equal(cleanSchedule([e, { ...e, id: 2 }, { ...e, id: 3, episode: 4 }]).length, 2);
});
