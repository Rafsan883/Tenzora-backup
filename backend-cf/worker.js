// TenZora backend-core on Cloudflare: thin Worker -> single Durable Object
// running the original Express app unchanged (src/app.js).
// Data stays in MongoDB Atlas; DO keeps the Mongoose connection warm.
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { setCfBindings } from './src/utils/cfBindings.js';
import { parseIdleMs, alarmDecision, alarmArmAt } from './src/utils/idleDisconnect.js';

const PORT = 5001;

export class BackendCore extends DurableObject {
  boot() {
    const knownAutoKeys = [
      'AUTO_COMMENTS_ENABLED','AUTO_COMMENT_SECRET','AUTO_COMMENT_USER_MODE','AUTO_COMMENTS_PER_RUN',
      'AUTO_COMMENT_DEMO_USERNAMES','AUTO_COMMENT_EXTRA_USERNAMES','AUTO_COMMENT_LANGUAGE',
      'AUTO_COMMENT_MIN_INTERVAL_MINUTES','AUTO_COMMENT_MAX_INTERVAL_MINUTES','AUTO_COMMENT_SKIP_PROBABILITY','AUTO_COMMENT_ACCOUNT_COOLDOWN_MINUTES',
      'AUTO_COMMENT_EPISODE_COOLDOWN_MINUTES','AUTO_COMMENT_PER_EPISODE_CAP','AUTO_COMMENT_EMOJI_RATE',
      'AUTO_COMMENT_POOL_TRENDING','AUTO_COMMENT_POOL_TOP','AUTO_COMMENT_POOL_RECENT','AUTO_COMMENT_POOL_LONG_TAIL',
      'AUTO_COMMENT_WEIGHT_COMMENT','AUTO_COMMENT_WEIGHT_QUESTION','AUTO_COMMENT_WEIGHT_REPLY','AUTO_COMMENT_WEIGHT_LIKE',
      'AUTO_COMMENT_INCLUDE_OLD_AI_BOTS','AUTO_COMMENT_COMMENT_SERVICE_URL',
      'OLD_AI_BOT_ENABLED','OLD_AI_EPISODE_COMMENTS_ENABLED',
    ];
    for (const key of knownAutoKeys) if (!(key in this.env)) delete process.env[key];
    for (const [key, value] of Object.entries(this.env)) {
      if (typeof value !== 'string') continue;
      // Auto-comment vars must reflect dashboard changes on the next cron
      // run even in a warm Durable Object isolate, so always refresh them.
      // Other vars keep first-boot semantics.
      if (key.startsWith('AUTO_COMMENT') || key.startsWith('OLD_AI_') || key.startsWith('ANILIST_') || key.startsWith('DISCORD_') || key.startsWith('MAL_') || key.startsWith('MYANIMELIST_') || key === 'BACKEND_IDLE_DISCONNECT_MS') process.env[key] = value;
      else process.env[key] ??= value;
    }
    process.env.CF_WORKER = 'true';
    // D1 (tenzora-seo catalogue) + KV (ANIKO_CACHE) are objects, not strings,
    // so the process.env loop above cannot carry them. Hand them to the
    // Express app before it is imported; controllers read them through
    // src/utils/cfBindings.js and fall back to their original behaviour when
    // a binding is absent. Bindings are declared in wrangler.jsonc.
    setCfBindings(this.env);
    this.ready ??= (async () => {
      const { default: app } = await import('./src/app.js');
      // DO duration fix (2026-12-26): no warm Mongo connect at boot. The
      // old warm connect opened the pool (sockets + heartbeat) on every
      // cold boot, including health-check-only wakes, and held the DO
      // awake. Connect is lazy per-request in app.js middleware, which
      // already retries/fails fast; the first Mongo-backed request pays
      // the connect latency instead of every idle wake paying duration.
      await new Promise((resolve, reject) => {
        const isAddrInUse = (err) =>
          Boolean(err) && (err.code === 'EADDRINUSE' || /EADDRINUSE/i.test(String(err.message || err)));
        const onListenError = (err) => {
          // DO restart in same isolate: previous instance's server may still
          // hold the port. That server serves the same app, so reuse it
          // instead of crashing every request with EADDRINUSE (1101).
          if (isAddrInUse(err)) {
            console.warn('port already bound, reusing existing server');
            resolve();
          } else {
            reject(err);
          }
        };
        try {
          const srv = app.listen(PORT, resolve);
          if (srv && typeof srv.once === 'function') srv.once('error', onListenError);
          this.server = srv;
        } catch (err) {
          onListenError(err);
        }
      });
    })().catch((err) => { this.ready = null; throw err; });
    return this.ready;
  }

  idleMs() {
    // BACKEND_IDLE_DISCONNECT_MS: unset = 2min default, 0/off = disabled
    // (previous behaviour), values under 2min are clamped. See
    // src/utils/idleDisconnect.js. Reversible from the dashboard vars
    // without a code change.
    return parseIdleMs(this.env.BACKEND_IDLE_DISCONNECT_MS);
  }

  async fetch(request) {
    this.inFlight = (this.inFlight || 0) + 1;
    this.lastActivity = Date.now();
    let streaming = false;
    try {
      await this.boot();
      const res = await handleAsNodeRequest(PORT, request);
      // v2: keep inFlight until body fully sent, so alarm can never
      // disconnect Mongo mid-stream (v1 decremented at headers).
      if (res.body) {
        streaming = true;
        let finished=false; const done = async () => { if(finished) return; finished=true; this.inFlight -= 1; this.lastActivity = Date.now(); const armAt = alarmArmAt({ idleMs: this.idleMs(), alarmAt: this.alarmAt, now: Date.now() }); if (armAt) { this.alarmAt = armAt; await this.ctx.storage.setAlarm(armAt).catch(() => {}); } };
        const tracked = res.body.pipeThrough(new TransformStream({ flush: done }));
        return new Response(tracked, res);
      }
      return res;
    } finally {
      if (streaming) { /* decrement happens in stream flush */ }
      else {
      this.inFlight -= 1;
      this.lastActivity = Date.now();
      const armAt = alarmArmAt({ idleMs: this.idleMs(), alarmAt: this.alarmAt, now: Date.now() });
      if (armAt) {
        this.alarmAt = armAt;
        // Storage alarm is the only timer used: it wakes the DO once,
        // after the idle window, instead of a setInterval pinning it.
        await this.ctx.storage.setAlarm(armAt).catch(() => {});
      }
      }
    }
  }

  // Idle disconnect: after BACKEND_IDLE_DISCONNECT_MS with no request in
  // flight, close the Mongo pool so no outbound socket/heartbeat holds
  // this DO awake; it can then evict like the hibernating comment/watch
  // Workers. Express stays bound (EADDRINUSE reuse path in boot()); the
  // next Mongo-backed request reconnects via app.js middleware. If a
  // request is running or activity is newer than the alarm, reschedule —
  // never disconnect under live work. Auto-comment cron forwarding is
  // handled by the outer Worker scheduled() handler below.
  async alarm() {
    this.alarmAt = null;
    const idleMs = this.idleMs();
    const decision = alarmDecision({
      idleMs,
      inFlight: this.inFlight || 0,
      lastActivity: this.lastActivity || 0,
      now: Date.now(),
    });
    if (decision.action === 'reschedule') {
      this.alarmAt = Date.now() + decision.inMs;
      await this.ctx.storage.setAlarm(this.alarmAt).catch(() => {});
      return;
    }
    if (decision.action !== 'disconnect') return;
    try {
      const { disconnectDB, isDBConnected } = await import('./src/config/db.js');
      if (isDBConnected()) {
        await disconnectDB();
        console.log('idle disconnect: Mongo pool closed after', idleMs, 'ms idle');
      }
    } catch (err) {
      console.error('idle disconnect failed:', err.message);
    }
  }
}

// Instance name bumped 2027-01-02: the warm 'backend-core' Durable Object
// kept serving the pre-email-fix script version after deploy (logs showed
// old version id minutes later, verification/magic emails still failing),
// and the */5 cron keeps it warm so it may never evict. A fresh instance
// name guarantees new code; DO storage only held the idle alarm, all data
// is in MongoDB/D1/KV. Bumped to v5 2027-01-02 for the avatar-upload validation deploy, then
// to v6 2027-01-02 when ANILIST_OAUTH_ENABLED flipped to true: the warm
// v5 instance kept serving the old env (anilist_not_configured). Bumped to v9
// 2027-01-02 when DISCORD_CLIENT_ID/SECRET were added: warm v8 kept old env.
// Bumped to v10 2027-01-02 when MAL_CLIENT_ID/SECRET were added: warm v9 kept old env (mal_not_configured).
const backend = (env) =>
  env.BACKEND.get(env.BACKEND.idFromName('backend-core-v10'), {
    locationHint: env.LOCATION_HINT || 'apac',
  });

// DO duration fix (2026-12-26): answer the two probe paths in the outer
// Worker so health checks / root hits never wake the Durable Object at
// all. Responses are byte-identical to the Express routes in src/app.js
// (GET / -> "API running", GET /health -> {"status":"ok",...}); every
// other path, method, and header goes to the DO exactly as before.
const PROBE_CORS_ORIGINS = new Set([
  'https://tenzoraonline.cv', 'https://www.tenzoraonline.cv',
  'https://tenzoraa.pages.dev', 'https://tenzora.dpdns.org',
  'https://www.tenzora.dpdns.org', 'https://tenzora-testing.pages.dev',
  'https://tenzora.top',
  'https://www.tenzora.top', 'https://tenzora.pages.dev',
  'https://anixo.pages.dev',
]);
function probeResponse(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const { pathname } = new URL(request.url);
  if (pathname !== '/' && pathname !== '/health') return null;
  const headers = { 'Cache-Control': 'no-store' };
  const origin = request.headers.get('Origin');
  if (origin && PROBE_CORS_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers.Vary = 'Origin';
  }
  const body = pathname === '/'
    ? 'API running'
    : JSON.stringify({ status: 'ok', service: 'backend-core', preview: false });
  headers['Content-Type'] = pathname === '/'
    ? 'text/html; charset=utf-8'
    : 'application/json; charset=utf-8';
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}

export default {
  fetch: (request, env) => probeResponse(request) || backend(env).fetch(request),
  async scheduled(event, env, ctx) {
    // Live AI reply/episode/post cycles are owned by anixo-worker. This
    // Worker intentionally handles only the auto-comment trigger and ignores
    // any other cron event instead of duplicating those AI cycles.
    if (event.cron !== '*/5 * * * *') return;
    // Auto-comments live in this production Worker (tenzora-backend):
    // MongoDB Atlas holds users/realtimecomments; D1 is catalog-only.
    if (String(env.AUTO_COMMENTS_ENABLED || '').trim().toLowerCase() !== 'true' || String(env.AUTO_COMMENT_SECRET || '').length < 32) return;
    const call = (path, body) => backend(env).fetch(new Request(`https://backend.internal${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auto-Comment-Secret': env.AUTO_COMMENT_SECRET,
        'X-Idempotency-Key': `cf-cron-${event.scheduledTime || event.cron}`,
      },
      body: JSON.stringify(body),
    })).then(async (r) => console.log('cron', path, r.status, (await r.text()).slice(0, 500)));
    // Demo profile stats: bounded seed batch, then idempotent daily
    // advance — claims inside make every repeat tick a no-op.
    ctx.waitUntil(Promise.all([
      call('/api/internal/auto-comment', {}),
      call('/api/internal/demo-profile-stats', { mode: 'auto' }),
    ]));
  },
};
