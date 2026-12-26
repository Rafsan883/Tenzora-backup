// Idle-disconnect policy for the backend Durable Object (DO duration fix).
//
// Why: the backend DO is a singleton running Express + Mongoose. An open
// MongoDB pool (outbound TCP sockets + 60s heartbeat monitor) keeps the DO
// awake between requests, and DO duration is billed for every awake second
// (128MB flat = 0.128 GB-sec/sec). Comment/watch Workers were fixed by
// WebSocket hibernation; the backend has no WebSocket, so the equivalent is
// to close the Mongo pool after an idle period and let the DO evict. The
// next request reconnects through the existing app.js middleware.
//
// Pure functions only, so the policy is exhaustively unit/fuzz testable
// without Cloudflare or MongoDB. worker.js owns the actual alarm + state.

export const MIN_IDLE_MS = 120000; // never disconnect sooner than 2 minutes
export const DEFAULT_IDLE_MS = 120000; // 2 minutes when var is unset (aggressive: open tabs poll every 30-60s, so active sessions never disconnect; only truly idle gaps sleep)

// Parse BACKEND_IDLE_DISCONNECT_MS.
//   unset/empty        -> DEFAULT_IDLE_MS (fix on by default)
//   "0"/"off"/"false"  -> 0 (disabled, previous behaviour)
//   number >= MIN      -> that number (floored)
//   number < MIN (>0)  -> MIN_IDLE_MS (clamped, never dangerously short)
//   garbage/negative   -> DEFAULT_IDLE_MS (fail safe to the fix, not to
//                         a permanently-awake DO, and never to 0ms churn)
export function parseIdleMs(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_IDLE_MS;
  const s = String(raw).trim().toLowerCase();
  if (s === '') return DEFAULT_IDLE_MS;
  if (s === '0' || s === 'off' || s === 'false' || s === 'disabled') return 0;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_IDLE_MS;
  if (n === 0) return 0;
  return Math.max(MIN_IDLE_MS, Math.floor(n));
}

// Decide what the alarm handler should do.
// Returns { action: 'disconnect' } or { action: 'reschedule', inMs } or
// { action: 'none' } (disabled).
export function alarmDecision({ idleMs, inFlight, lastActivity, now }) {
  if (!idleMs || idleMs <= 0) return { action: 'none' };
  const idleFor = now - (lastActivity || 0);
  if ((inFlight || 0) > 0) {
    // A request is still running: never disconnect under it. Recheck after
    // a short bounded delay so a hung request cannot pin the pool forever
    // in alarm terms, but also cannot be cut off.
    return { action: 'reschedule', inMs: Math.min(idleMs, 60000) };
  }
  if (idleFor < idleMs) {
    return { action: 'reschedule', inMs: Math.max(1000, idleMs - idleFor) };
  }
  return { action: 'disconnect' };
}

// Decide whether fetch() needs to (re)arm the storage alarm. Arming writes
// to DO storage, so avoid a write on every request: keep an existing alarm
// if it fires within the acceptable window; the alarm handler reschedules
// itself if activity happened after it was armed. Returns the timestamp to
// set, or null to leave the existing alarm alone.
export function alarmArmAt({ idleMs, alarmAt, now }) {
  if (!idleMs || idleMs <= 0) return null;
  const target = now + idleMs;
  if (alarmAt && alarmAt > now && alarmAt <= target) return null; // soon enough
  return target;
}

// Paths that never touch Mongoose (verified: no models/mongoose import in
// their route files, and they do not call controllers that do). A hit on
// these must not warm/hold the Mongo pool. Everything else — auth/login,
// users, watchlist, progress, mana, community, internal comments,
// auto-comment, seo catalog, ai, ai-bot, support — still connects first,
// exactly as before.
const NON_MONGO_PREFIXES = ['/api/anime', '/api/proxy', '/api/analytics'];
export function needsMongo(pathname) {
  let p = String(pathname || '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  if (p === '/' || p === '/health') return false;
  for (const prefix of NON_MONGO_PREFIXES) {
    if (p === prefix || p.startsWith(prefix + '/')) return false;
  }
  return true;
}
