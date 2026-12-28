import { test } from 'node:test';
import assert from 'node:assert';
import { SECTIONS, fetchUpstream, refreshSection, onRequestGet } from '../functions/api/home-sections.js';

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

test('all six sections defined with TTLs', () => {
  assert.deepEqual(Object.keys(SECTIONS).sort(), ['completed', 'new', 'popular', 'top-movies', 'trending', 'upcoming']);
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
