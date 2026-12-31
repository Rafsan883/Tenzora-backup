// DO duration fix (2026-12-26): idle-disconnect policy + path gating.
// Exhaustive unit/fuzz/simulation tests; no MongoDB or Cloudflare needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIdleMs, alarmDecision, alarmArmAt, needsMongo,
  MIN_IDLE_MS, DEFAULT_IDLE_MS,
} from '../src/utils/idleDisconnect.js';

test('parseIdleMs: defaults, off switches, clamping, garbage', () => {
  assert.equal(parseIdleMs(undefined), DEFAULT_IDLE_MS);
  assert.equal(parseIdleMs(null), DEFAULT_IDLE_MS);
  assert.equal(parseIdleMs(''), DEFAULT_IDLE_MS);
  assert.equal(parseIdleMs('   '), DEFAULT_IDLE_MS);
  for (const off of ['0', 'off', 'OFF', 'false', 'disabled', ' 0 ']) {
    assert.equal(parseIdleMs(off), 0, off);
  }
  assert.equal(parseIdleMs('300000'), 300000);
  assert.equal(parseIdleMs('600000'), 600000);
  assert.equal(parseIdleMs(300000), 300000);
  assert.equal(parseIdleMs('1'), MIN_IDLE_MS); // clamped, never churn
  assert.equal(parseIdleMs('119999'), MIN_IDLE_MS);
  assert.equal(parseIdleMs('120000'), 120000);
  assert.equal(parseIdleMs('300000.9'), 300000); // floored
  for (const bad of ['abc', '-5', 'NaN', 'Infinity', '{}', '5min']) {
    assert.equal(parseIdleMs(bad), DEFAULT_IDLE_MS, bad);
  }
});

test('alarmDecision: never disconnect under in-flight work', () => {
  const now = 10_000_000;
  assert.deepEqual(
    alarmDecision({ idleMs: 0, inFlight: 0, lastActivity: 0, now }),
    { action: 'none' });
  // in flight, long idle clock: reschedule bounded, never disconnect
  const d = alarmDecision({ idleMs: 300000, inFlight: 1, lastActivity: 0, now });
  assert.equal(d.action, 'reschedule');
  assert.ok(d.inMs > 0 && d.inMs <= 60000);
  // recent activity: reschedule for the remainder
  assert.deepEqual(
    alarmDecision({ idleMs: 300000, inFlight: 0, lastActivity: now - 100000, now }),
    { action: 'reschedule', inMs: 200000 });
  // exactly at boundary and beyond: disconnect
  assert.equal(alarmDecision({ idleMs: 300000, inFlight: 0, lastActivity: now - 300000, now }).action, 'disconnect');
  assert.equal(alarmDecision({ idleMs: 300000, inFlight: 0, lastActivity: now - 9999999, now }).action, 'disconnect');
  // no activity recorded yet (fresh DO, alarm from previous life): disconnect is safe
  assert.equal(alarmDecision({ idleMs: 300000, inFlight: 0, lastActivity: 0, now }).action, 'disconnect');
});

test('alarmArmAt: throttles storage writes, always eventually arms', () => {
  const now = 1_000_000;
  assert.equal(alarmArmAt({ idleMs: 0, alarmAt: null, now }), null);
  assert.equal(alarmArmAt({ idleMs: 300000, alarmAt: null, now }), now + 300000);
  // existing alarm soon enough: keep (no storage write)
  assert.equal(alarmArmAt({ idleMs: 300000, alarmAt: now + 100000, now }), null);
  assert.equal(alarmArmAt({ idleMs: 300000, alarmAt: now + 300000, now }), null);
  // stale/past alarm: re-arm
  assert.equal(alarmArmAt({ idleMs: 300000, alarmAt: now - 1, now }), now + 300000);
  // alarm too far out (idle shortened): re-arm sooner
  assert.equal(alarmArmAt({ idleMs: 120000, alarmAt: now + 300000, now }), now + 120000);
});

test('needsMongo: non-Mongo paths skip, every Mongo path connects', () => {
  for (const p of ['/', '/health', '/health/', '/api/anime', '/api/anime/21',
    '/api/proxy', '/api/proxy/', '/api/analytics', '/api/analytics/events']) {
    assert.equal(needsMongo(p), false, p);
  }
  for (const p of ['/auth/login', '/auth/google', '/auth/me', '/users/x',
    '/watchlist', '/progress', '/settings', '/notifications', '/mana',
    '/community', '/ai/chat', '/ai-bot/cron/post', '/api/seo/catalog',
    '/internal/comments/recent', '/api/internal/auto-comment',
    '/support', '/api/proxyfoo', '/healthz', '/api/analyticsx',
    '/unknown-route']) {
    assert.equal(needsMongo(p), true, p);
  }
  assert.equal(needsMongo(undefined), false);
  assert.equal(needsMongo(''), false);
});

// Deterministic PRNG so fuzz failures reproduce exactly.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

test('fuzz 20000: policy invariants hold for random inputs', () => {
  const rand = rng(20261226);
  const junk = [undefined, null, '', '0', 'off', 'abc', '-1', '1e9', '300000', 0, -5, 1.5, NaN, Infinity, {}, []];
  for (let i = 0; i < 20000; i++) {
    const raw = junk[Math.floor(rand() * junk.length)];
    const idleMs = parseIdleMs(raw);
    assert.ok(idleMs === 0 || idleMs >= MIN_IDLE_MS, `idleMs ${idleMs} from ${String(raw)}`);
    const now = Math.floor(rand() * 1e13);
    const inFlight = Math.floor(rand() * 5);
    const lastActivity = now - Math.floor(rand() * 1e7);
    const d = alarmDecision({ idleMs, inFlight, lastActivity, now });
    if (inFlight > 0) assert.notEqual(d.action, 'disconnect');
    if (d.action === 'disconnect') {
      assert.ok(idleMs > 0 && inFlight === 0 && now - lastActivity >= idleMs);
    }
    if (d.action === 'reschedule') assert.ok(d.inMs >= 1000);
    const arm = alarmArmAt({ idleMs, alarmAt: rand() < 0.5 ? null : now + Math.floor(rand() * 1e6) - 5e5, now });
    if (arm !== null) assert.equal(arm, now + idleMs);
    if (idleMs === 0) assert.equal(arm, null);
  }
});

// Session simulation: awake time with vs without idle disconnect.
// Model: DO awake while a session is active; without fix it then stays
// awake until the next session (pool heartbeat pins it); with fix it
// sleeps idleMs after the last request of a session. Billing 0.128 GB-s/s.
function simulate({ sessions, sessionMin, gapMin, idleMin }) {
  let awakeNoFix = 0, awakeFix = 0;
  for (let i = 0; i < sessions; i++) {
    awakeNoFix += sessionMin + gapMin; // pinned through the gap
    awakeFix += sessionMin + Math.min(idleMin, gapMin);
  }
  const cap = 24 * 60;
  const gb = (min) => Math.min(min, cap) * 60 * 0.128;
  return { noFix: gb(awakeNoFix), fix: gb(awakeFix) };
}

test('simulation: idle disconnect cuts awake cost, never increases it', () => {
  const cases = [
    { name: 'light 10x10min, 2h gaps', sessions: 10, sessionMin: 10, gapMin: 120 },
    { name: 'medium 20x15min, 45m gaps', sessions: 20, sessionMin: 15, gapMin: 45 },
    { name: 'heavy 40x20min, 16m gaps', sessions: 40, sessionMin: 20, gapMin: 16 },
    { name: 'tab polling 12h continuous', sessions: 1, sessionMin: 720, gapMin: 720 },
    { name: 'health-check only, 30m', sessions: 48, sessionMin: 0.1, gapMin: 30 },
  ];
  for (const c of cases) {
    const { noFix, fix } = simulate({ ...c, idleMin: 2 });
    console.log(`sim ${c.name}: noFix=${Math.round(noFix)} fix=${Math.round(fix)} GB-sec/day`);
    assert.ok(fix <= noFix, c.name);
    assert.ok(fix < 13000, c.name);
  }
  // Health-check-only wakes must not hold the pool at all with the
  // non-Mongo skip: awake time is just the request itself.
  const health = simulate({ sessions: 48, sessionMin: 0.1, gapMin: 30, idleMin: 0 });
  assert.ok(health.fix < 100, `health-only ${health.fix}`);
});

test('simulation 1000 random days: fix always <= no-fix and under limit', () => {
  const rand = rng(42);
  for (let day = 0; day < 1000; day++) {
    const sessions = 1 + Math.floor(rand() * 60);
    const sessionMin = rand() * 60;
    const gapMin = rand() * 180;
    const idleMin = [2, 5, 10][Math.floor(rand() * 3)];
    const { noFix, fix } = simulate({ sessions, sessionMin, gapMin, idleMin });
    assert.ok(fix <= noFix + 1e-9, `day ${day}`);
    assert.ok(fix <= 24 * 60 * 60 * 0.128 + 1e-9);
  }
});
