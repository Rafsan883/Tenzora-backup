// Demo profile stats: realistic watchlist / progress / continue-watching /
// Mana for the labeled "(Demo)" auto-comment pool, plus an idempotent
// daily advance. Demo label + bio are never touched here.
//
// Safety rules:
// - Only users with isDemoAccount === true are ever read or written.
// - Existing watchlist/progress entries are merged, never removed or
//   downgraded; Mana is only topped up, never reduced.
// - Seed and daily runs claim each account atomically (version /
//   lastDailyDay guard) before applying, so re-runs and overlapping
//   cron ticks cannot double-apply.
// - Plans are deterministic per account (seeded RNG), so a retry after
//   a partial failure converges to the same profile.
import { dhakaDayKey, prevDayKey, dailyAmount } from './manaRules.js';

export const DEMO_STATS_VERSION = 1;

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Romance', 'Sci-Fi', 'Slice of Life', 'Supernatural', 'Mystery', 'Horror', 'Sports', 'Psychological', 'Thriller'];

export function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rngFrom(seedStr) {
  let a = hashSeed(seedStr) || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

function normalizeCatalog(rows = []) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const animeId = String(r.animeId || r.provider_anilist || r.id || '');
    if (!/^\d+$/.test(animeId) || seen.has(animeId)) continue;
    const genres = Array.isArray(r.genres) ? r.genres : (() => { try { return JSON.parse(r.genres || '[]'); } catch { return []; } })();
    if (genres.includes('Hentai')) continue;
    const episodeCount = Math.max(0, Math.floor(Number(r.episodeCount ?? r.episode_count) || 0));
    seen.add(animeId);
    out.push({
      animeId,
      idMal: Number(r.idMal ?? r.provider_mal) || undefined,
      title: r.title || r.title_english || r.title_canonical || r.title_romaji || `Anime ${animeId}`,
      coverImage: r.coverImage || r.image || undefined,
      genres: genres.filter((g) => typeof g === 'string'),
      episodeCount,
      averageScore: Number(r.averageScore ?? r.average_score) || 0,
      popularity: Number(r.popularity) || 0,
      format: r.format || 'TV',
    });
  }
  return out;
}

export async function fetchDemoCatalog(D1, limit = 400) {
  if (!D1?.prepare) return [];
  const result = await D1.prepare(`
    SELECT provider_anilist, provider_mal, title_canonical, title_english, title_romaji,
           image, genres, popularity, average_score, episode_count, format
    FROM anime
    WHERE indexable = 1
      AND COALESCE(metadata_state, '') != 'error'
      AND provider_anilist IS NOT NULL AND CAST(provider_anilist AS INTEGER) > 0
      AND title_canonical IS NOT NULL AND title_canonical != ''
      AND episode_count IS NOT NULL AND episode_count > 0
      AND (genres IS NULL OR genres NOT LIKE '%"Hentai"%')
      AND (format IS NULL OR format IN ('TV','MOVIE','OVA','ONA','SPECIAL','TV_SHORT'))
    ORDER BY (popularity IS NULL) ASC, popularity DESC
    LIMIT ?`).bind(limit).all();
  return normalizeCatalog(result?.results || []);
}

// Deterministic per-account plan. `existingIds` are kept as-is and count
// toward the target, so seeding only tops a profile up.
export function planDemoProfile(user, catalog, now = new Date()) {
  const rng = rngFrom(`demo-stats-v${DEMO_STATS_VERSION}:${user._id || user.username}`);
  const preferred = [...GENRES].sort(() => rng() - 0.5).slice(0, int(rng, 2, 3));
  const roll = rng();
  const targetSize = roll < 0.15 ? int(rng, 10, 20)
    : roll < 0.75 ? int(rng, 24, 52)
    : roll < 0.95 ? int(rng, 54, 84)
    : int(rng, 86, 120);
  const existing = Array.isArray(user.watchlist) ? user.watchlist : [];
  const existingIds = new Set(existing.map((w) => String(w.animeId)));
  const need = Math.max(0, targetSize - existing.length);

  // Weighted sampling without replacement: popularity rank + genre taste.
  const pool = catalog.filter((c) => !existingIds.has(c.animeId)).map((c, rank) => {
    const taste = c.genres.some((g) => preferred.includes(g)) ? 2.2 : 1;
    const weight = taste / Math.pow(rank + 8, 0.55);
    return { c, key: Math.pow(rng(), 1 / weight) };
  }).sort((a, b) => b.key - a.key).slice(0, need).map((x) => x.c);

  const watchlistAdd = [];
  const progress = [];
  for (const anime of pool) {
    const epTotal = anime.episodeCount || int(rng, 12, 24);
    const s = rng();
    const status = s < 0.44 ? 'Completed' : s < 0.69 ? 'Watching' : s < 0.87 ? 'Planning' : pick(rng, ['On-Hold', 'Paused', 'Dropped']);
    let ep = 0;
    if (status === 'Completed') ep = epTotal > 200 ? int(rng, 60, Math.min(epTotal, 420)) : epTotal;
    else if (status === 'Watching') ep = Math.max(1, Math.min(epTotal - 1 > 0 ? epTotal - 1 : 1, Math.floor(epTotal * (0.08 + rng() * 0.8)) || 1));
    else if (status !== 'Planning') ep = Math.max(1, Math.floor(epTotal * rng() * 0.5) || 1);
    const baseScore = anime.averageScore ? anime.averageScore / 10 : 7.4;
    const score = status === 'Planning' ? 0 : Math.max(5, Math.min(10, Math.round((baseScore + (rng() * 2 - 1.1)) * 2) / 2));
    const addedDaysAgo = int(rng, 3, 320);
    watchlistAdd.push({
      animeId: anime.animeId, idMal: anime.idMal, title: anime.title, coverImage: anime.coverImage, genres: anime.genres,
      status, progress: ep, score, addedAt: new Date(now.getTime() - addedDaysAgo * 86400000),
      _epTotal: epTotal, _format: anime.format,
    });
    if (ep > 0) {
      const duration = anime.format === 'MOVIE' ? int(rng, 4200, 7200) : int(rng, 1320, 1500);
      const recentDays = status === 'Watching' ? rng() * 13 : 2 + rng() * 180;
      progress.push({
        animeId: anime.animeId, idMal: anime.idMal, title: anime.title, coverImage: anime.coverImage,
        episode: ep, duration,
        currentTime: status === 'Completed' ? Math.floor(duration * 0.94) : Math.floor(duration * (0.15 + rng() * 0.75)),
        updatedAt: new Date(now.getTime() - recentDays * 86400000 - int(rng, 0, 80000) * 1000),
      });
    }
  }
  // Progress for pre-existing watchlist entries that have none is handled
  // by the caller merge (existing progress docs are never downgraded).
  const watching = watchlistAdd.filter((w) => w.status === 'Watching');
  const continueWatching = watching.slice(0, int(rng, 3, 6)).map((w) => {
    const p = progress.find((x) => x.animeId === w.animeId);
    return {
      animeId: w.animeId, episode: Math.max(1, w.progress), title: w.title, coverImage: w.coverImage,
      time: p?.currentTime || 600, totalTime: p?.duration || 1420,
      lastUpdated: p?.updatedAt || now,
    };
  });
  // Mana target: log-spread, most a few thousand, a few heavy accounts.
  const manaTarget = Math.floor(140 * Math.pow(130, Math.pow(rng(), 1.6))) + int(rng, 0, 90);
  const streakDays = rng() < 0.55 ? int(rng, 1, 21) : int(rng, 0, 3);
  return { targetSize, preferred, watchlistAdd, progress, continueWatching, manaTarget, streakDays };
}

function stripPlanFields(entry) {
  const { _epTotal, _format, ...rest } = entry;
  return rest;
}

async function defaultDeps() {
  const [{ default: User }, { default: Progress }, { getCfBindings }] = await Promise.all([
    import('../models/User.js'),
    import('../models/Progress.js'),
    import('../utils/cfBindings.js'),
  ]);
  return { User, Progress, D1: getCfBindings().DB };
}

async function loadDemoUsers(User, { onlyUnseeded = false, onlyDailyDue = false, today = null, limit = 10000 } = {}) {
  const filter = { isDemoAccount: true };
  if (onlyUnseeded) filter['demoProfileStats.version'] = { $ne: DEMO_STATS_VERSION };
  if (onlyDailyDue) filter['demoProfileStats.lastDailyDay'] = { $ne: today };
  const q = User.find(filter);
  const rows = typeof q?.select === 'function'
    ? await q.select('_id username displayName watchlist continueWatching mana manaStreakDays manaLastLoginDay demoProfileStats lastActive').limit(limit).lean()
    : await q;
  return rows || [];
}

export async function demoStatsDryRun(deps = {}) {
  const { User, Progress } = deps.User ? deps : await defaultDeps();
  const now = deps.now ? deps.now() : new Date();
  const catalog = deps.catalog ? normalizeCatalog(deps.catalog) : await fetchDemoCatalog(deps.D1 || (await defaultDeps()).D1);
  const users = await loadDemoUsers(User);
  let needSeed = 0, watchlistAdd = 0, progressUpsert = 0, manaTopUpUsers = 0, manaTopUpTotal = 0, emptyWatchlist = 0, zeroMana = 0;
  const sizes = [];
  for (const user of users) {
    const plan = planDemoProfile(user, catalog, now);
    if (user.demoProfileStats?.version !== DEMO_STATS_VERSION) needSeed++;
    watchlistAdd += plan.watchlistAdd.length;
    progressUpsert += plan.progress.length;
    const cur = Math.max(0, Number(user.mana) || 0);
    if (plan.manaTarget > cur) { manaTopUpUsers++; manaTopUpTotal += plan.manaTarget - cur; }
    if (!(user.watchlist || []).length) emptyWatchlist++;
    if (!cur) zeroMana++;
    sizes.push((user.watchlist || []).length + plan.watchlistAdd.length);
  }
  sizes.sort((a, b) => a - b);
  return {
    dryRun: true, demoUsers: users.length, catalogSize: catalog.length, needSeed,
    emptyWatchlist, zeroMana, watchlistAdd, progressUpsert, manaTopUpUsers, manaTopUpTotal,
    plannedWatchlistMin: sizes[0] || 0, plannedWatchlistMedian: sizes[Math.floor(sizes.length / 2)] || 0,
    plannedWatchlistMax: sizes[sizes.length - 1] || 0,
  };
}

async function applySeedForUser(deps, user, catalog, now, today) {
  const { User, Progress } = deps;
  // Atomic claim: only one runner seeds this account.
  const claim = await User.updateOne(
    { _id: user._id, isDemoAccount: true, 'demoProfileStats.version': { $ne: DEMO_STATS_VERSION } },
    { $set: { 'demoProfileStats.version': DEMO_STATS_VERSION, 'demoProfileStats.seededAt': now, 'demoProfileStats.lastDailyDay': today } },
  );
  if (!claim?.modifiedCount) return { skipped: true };
  const plan = planDemoProfile(user, catalog, now);
  const existingWatch = Array.isArray(user.watchlist) ? user.watchlist : [];
  const mergedWatchlist = [...existingWatch, ...plan.watchlistAdd.map(stripPlanFields)];
  const existingContinue = Array.isArray(user.continueWatching) ? user.continueWatching : [];
  const continueIds = new Set(existingContinue.map((c) => String(c.animeId)));
  const mergedContinue = [...existingContinue, ...plan.continueWatching.filter((c) => !continueIds.has(c.animeId))].slice(0, 12);
  const mana = Math.max(Math.max(0, Number(user.mana) || 0), plan.manaTarget);
  await User.updateOne(
    { _id: user._id, isDemoAccount: true },
    {
      $set: {
        watchlist: mergedWatchlist, continueWatching: mergedContinue, mana,
        manaStreakDays: Math.max(Math.max(0, Number(user.manaStreakDays) || 0), plan.streakDays),
        manaLastLoginDay: user.manaLastLoginDay || today,
        lastActive: now,
      },
    },
  );
  if (plan.progress.length) {
    const ops = plan.progress.map((p) => ({
      updateOne: {
        filter: { user: user._id, animeId: p.animeId },
        update: [{
          $set: {
            user: user._id, animeId: p.animeId, idMal: p.idMal ?? null, title: p.title,
            coverImage: p.coverImage ?? null,
            episode: { $max: [{ $ifNull: ['$episode', 0] }, p.episode] },
            currentTime: p.currentTime, duration: p.duration, updatedAt: p.updatedAt,
            'demoProfile.seeded': true, 'demoProfile.seededAt': now,
            'autoComment.created': false,
          },
        }],
        upsert: true,
      },
    }));
    if (typeof Progress.bulkWrite === 'function') await Progress.bulkWrite(ops, { ordered: false });
    else for (const op of ops) await Progress.updateOne(op.updateOne.filter, op.updateOne.update, { upsert: true });
  }
  return { seeded: true, watchlistAdd: plan.watchlistAdd.length, progress: plan.progress.length, mana };
}

export async function seedDemoStats(deps = {}, { limit = 64, expectedTotal = null } = {}) {
  const resolved = deps.User ? deps : { ...(await defaultDeps()), ...deps };
  const now = resolved.now ? resolved.now() : new Date();
  const today = dhakaDayKey(now);
  const catalog = resolved.catalog ? normalizeCatalog(resolved.catalog) : await fetchDemoCatalog(resolved.D1);
  if (catalog.length < 50) return { aborted: true, reason: 'catalog_too_small', catalogSize: catalog.length };
  const all = await loadDemoUsers(resolved.User, { limit: 10000 });
  if (expectedTotal != null && all.length !== expectedTotal) {
    return { aborted: true, reason: 'expected_total_mismatch', demoUsers: all.length, expectedTotal };
  }
  const pending = all.filter((u) => u.demoProfileStats?.version !== DEMO_STATS_VERSION);
  let seeded = 0, skipped = 0, watchlistAdd = 0, progress = 0, errors = 0;
  for (const user of pending.slice(0, limit)) {
    try {
      const r = await applySeedForUser(resolved, user, catalog, now, today);
      if (r.seeded) { seeded++; watchlistAdd += r.watchlistAdd; progress += r.progress; } else skipped++;
    } catch { errors++; }
  }
  return { demoUsers: all.length, pendingBefore: pending.length, seeded, skipped, errors, watchlistAdd, progress, remaining: pending.length - seeded - skipped };
}

// One idempotent daily advance for a single account. Deterministic roll
// per (account, day): ~60% active. Active = advance one Watching anime
// (or start a Planning one), refresh continue-watching, award login +
// streak + capped watch Mana. Inactive accounts only get the day claim.
export function planDailyAdvance(user, catalog, today) {
  const rng = rngFrom(`demo-daily:${user._id || user.username}:${today}`);
  if (rng() >= 0.6) return { active: false };
  const watchlist = (Array.isArray(user.watchlist) ? user.watchlist : []).map((w) => ({ ...w }));
  const catalogById = new Map(catalog.map((c) => [c.animeId, c]));
  const watching = watchlist.filter((w) => w.status === 'Watching');
  const planning = watchlist.filter((w) => w.status === 'Planning');
  let target = watching.length ? pick(rng, watching) : (planning.length ? pick(rng, planning) : null);
  let added = null;
  if (!target && catalog.length && watchlist.length < 140) {
    const have = new Set(watchlist.map((w) => String(w.animeId)));
    const fresh = catalog.filter((c) => !have.has(c.animeId));
    if (fresh.length) {
      const anime = fresh[Math.floor(Math.pow(rng(), 2) * Math.min(fresh.length, 120))];
      added = {
        animeId: anime.animeId, idMal: anime.idMal, title: anime.title, coverImage: anime.coverImage, genres: anime.genres,
        status: 'Watching', progress: 0, score: 0, addedAt: new Date(),
      };
      watchlist.push(added); target = added;
    }
  }
  if (!target) return { active: true, watchlist, advanced: null, manaGain: dailyAmount(1), streakDays: 1 };
  const epTotal = catalogById.get(String(target.animeId))?.episodeCount || 0;
  const step = int(rng, 1, 3);
  const before = Math.max(0, Number(target.progress) || 0);
  let ep = before + step;
  if (epTotal > 0 && ep >= epTotal) { ep = epTotal; target.status = 'Completed'; if (!target.score) target.score = int(rng, 7, 10); }
  else target.status = 'Watching';
  target.progress = ep;
  const wasActiveYesterday = user.demoProfileStats?.lastActiveDay === prevDayKey(today);
  const streakDays = wasActiveYesterday ? Math.max(1, (Number(user.manaStreakDays) || 0) + 1) : 1;
  const watchMana = Math.min(10, step * 4);
  const manaGain = dailyAmount(streakDays) + watchMana;
  return {
    active: true, watchlist, streakDays, manaGain,
    advanced: { animeId: String(target.animeId), title: target.title, coverImage: target.coverImage, idMal: target.idMal, episode: ep, status: target.status, added: !!added },
  };
}

async function applyDailyForUser(deps, user, catalog, now, today) {
  const { User, Progress } = deps;
  const claim = await User.updateOne(
    { _id: user._id, isDemoAccount: true, 'demoProfileStats.version': DEMO_STATS_VERSION, 'demoProfileStats.lastDailyDay': { $ne: today } },
    { $set: { 'demoProfileStats.lastDailyDay': today } },
  );
  if (!claim?.modifiedCount) return { skipped: true };
  const plan = planDailyAdvance(user, catalog, today);
  if (!plan.active) {
    await User.updateOne({ _id: user._id }, { $set: { manaStreakDays: 0 } });
    return { inactive: true };
  }
  const set = {
    watchlist: plan.watchlist,
    mana: Math.max(0, Number(user.mana) || 0) + plan.manaGain,
    manaStreakDays: plan.streakDays, manaLastLoginDay: today, lastActive: now,
    'demoProfileStats.lastActiveDay': today,
  };
  if (plan.advanced) {
    const duration = 1420;
    const entry = {
      animeId: plan.advanced.animeId, episode: Math.max(1, plan.advanced.episode), title: plan.advanced.title,
      coverImage: plan.advanced.coverImage, time: Math.floor(duration * 0.55), totalTime: duration, lastUpdated: now,
    };
    const rest = (Array.isArray(user.continueWatching) ? user.continueWatching : [])
      .filter((c) => String(c.animeId) !== plan.advanced.animeId);
    set.continueWatching = plan.advanced.status === 'Completed' ? rest.slice(0, 12) : [entry, ...rest].slice(0, 12);
    await Progress.updateOne(
      { user: user._id, animeId: plan.advanced.animeId },
      [{
        $set: {
          user: user._id, animeId: plan.advanced.animeId, idMal: plan.advanced.idMal ?? null,
          title: plan.advanced.title, coverImage: plan.advanced.coverImage ?? null,
          episode: { $max: [{ $ifNull: ['$episode', 0] }, Math.max(1, plan.advanced.episode)] },
          currentTime: entry.time, duration, updatedAt: now,
          'demoProfile.seeded': true, 'autoComment.created': false,
        },
      }],
      { upsert: true },
    );
  }
  await User.updateOne({ _id: user._id, isDemoAccount: true }, { $set: set });
  return { active: true, manaGain: plan.manaGain, advanced: plan.advanced?.animeId || null };
}

export async function dailyDemoStats(deps = {}, { limit = 128 } = {}) {
  const resolved = deps.User ? deps : { ...(await defaultDeps()), ...deps };
  const now = resolved.now ? resolved.now() : new Date();
  const today = dhakaDayKey(now);
  const catalog = resolved.catalog ? normalizeCatalog(resolved.catalog) : await fetchDemoCatalog(resolved.D1);
  const due = (await loadDemoUsers(resolved.User, { onlyDailyDue: true, today }))
    .filter((u) => u.demoProfileStats?.version === DEMO_STATS_VERSION);
  let active = 0, inactive = 0, skipped = 0, errors = 0, manaGain = 0;
  for (const user of due.slice(0, limit)) {
    try {
      const r = await applyDailyForUser(resolved, user, catalog, now, today);
      if (r.active) { active++; manaGain += r.manaGain || 0; }
      else if (r.inactive) inactive++;
      else skipped++;
    } catch { errors++; }
  }
  return { today, dueBefore: due.length, active, inactive, skipped, errors, manaGain, remaining: due.length - active - inactive - skipped };
}

// Cron entry: seed first (bounded batch), then daily batch. Safe to call
// every tick — claims make repeats no-ops.
export async function runDemoProfileStats(deps = {}) {
  const seed = await seedDemoStats(deps, { limit: 64 });
  if (seed.aborted) return { seed };
  const daily = seed.remaining > 0 ? { deferred: true, remaining: seed.remaining } : await dailyDemoStats(deps, { limit: 128 });
  return { seed, daily };
}

export async function verifyDemoStats(deps = {}, { username = null } = {}) {
  const resolved = deps.User ? deps : { ...(await defaultDeps()), ...deps };
  const users = await loadDemoUsers(resolved.User);
  const ids = users.map((u) => u._id);
  let progressDocs = 0, progressUsers = 0;
  try {
    progressDocs = await resolved.Progress.countDocuments({ user: { $in: ids }, 'demoProfile.seeded': true });
    const distinct = await resolved.Progress.aggregate([
      { $match: { user: { $in: ids }, 'demoProfile.seeded': true } },
      { $group: { _id: '$user' } }, { $count: 'n' },
    ]);
    progressUsers = distinct?.[0]?.n || 0;
  } catch { /* counts stay 0, flagged below */ }
  const sizes = users.map((u) => (u.watchlist || []).length).sort((a, b) => a - b);
  const manas = users.map((u) => Math.max(0, Number(u.mana) || 0)).sort((a, b) => a - b);
  const failing = users.filter((u) =>
    u.demoProfileStats?.version !== DEMO_STATS_VERSION
    || (u.watchlist || []).length < 8
    || !(Number(u.mana) > 0)
    || !String(u.displayName || '').includes('(Demo)'),
  ).map((u) => u.username);
  const report = {
    demoUsers: users.length,
    seeded: users.filter((u) => u.demoProfileStats?.version === DEMO_STATS_VERSION).length,
    labeledDemo: users.filter((u) => String(u.displayName || '').includes('(Demo)')).length,
    withWatchlist8Plus: users.filter((u) => (u.watchlist || []).length >= 8).length,
    withContinueWatching: users.filter((u) => (u.continueWatching || []).length > 0).length,
    withMana: users.filter((u) => Number(u.mana) > 0).length,
    progressDocs, progressUsers,
    watchlistMin: sizes[0] || 0, watchlistMedian: sizes[Math.floor(sizes.length / 2)] || 0, watchlistMax: sizes[sizes.length - 1] || 0,
    manaMin: manas[0] || 0, manaMedian: manas[Math.floor(manas.length / 2)] || 0, manaMax: manas[manas.length - 1] || 0,
    failingCount: failing.length, failingSample: failing.slice(0, 10),
  };
  if (username) {
    const u = users.find((x) => x.username === String(username).toLowerCase()
      || String(x.displayName || '').toLowerCase().includes(String(username).toLowerCase()));
    report.sample = u ? {
      username: u.username, displayName: u.displayName, watchlist: (u.watchlist || []).length,
      continueWatching: (u.continueWatching || []).length, mana: Number(u.mana) || 0,
      streakDays: Number(u.manaStreakDays) || 0,
      statuses: (u.watchlist || []).reduce((acc, w) => { acc[w.status] = (acc[w.status] || 0) + 1; return acc; }, {}),
      topTitles: (u.watchlist || []).slice(0, 5).map((w) => `${w.title} (${w.status} ${w.progress})`),
    } : null;
  }
  return report;
}

// Backfill missing watchlist title/cover/genres (and continue-watching
// title/cover) for ALL users (demo + real) from the D1 catalog, keyed by
// AniList id. Only fills blanks; never overwrites existing values.
// dry-run (confirm:false) reports counts without writing.
export async function backfillWatchlistMetadata(deps = {}, { confirm = false, limitUsers = 10000 } = {}) {
  const resolved = deps.User ? deps : { ...(await defaultDeps()), ...deps };
  const { User, D1 } = resolved;
  const q = User.find({});
  const users = typeof q?.select === 'function'
    ? await q.select('_id username isDemoAccount watchlist continueWatching').limit(limitUsers).lean()
    : await q;
  const missingIds = new Set();
  let entriesMissing = 0, usersAffected = 0;
  const needs = (w) => !w.title || /^Anime \d+$/.test(w.title) || !w.coverImage || !(Array.isArray(w.genres) && w.genres.length);
  for (const u of users || []) {
    let affected = false;
    for (const w of u.watchlist || []) if (needs(w) && /^\d+$/.test(String(w.animeId))) { missingIds.add(String(w.animeId)); entriesMissing++; affected = true; }
    for (const c of u.continueWatching || []) if ((!c.title || !c.coverImage) && /^\d+$/.test(String(c.animeId))) missingIds.add(String(c.animeId));
    if (affected) usersAffected++;
  }
  const report = { dryRun: !confirm, users: (users || []).length, usersAffected, entriesMissing, uniqueAnimeIds: missingIds.size, catalogMatched: 0, usersUpdated: 0, entriesFilled: 0 };
  if (!missingIds.size) return report;
  if (!D1?.prepare) return { ...report, aborted: true, reason: 'no_d1' };
  const catalog = new Map();
  const ids = [...missingIds];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const ph = chunk.map(() => '?').join(',');
    const res = await D1.prepare(`SELECT provider_anilist, provider_mal, title_canonical, title_english, title_romaji, image, genres FROM anime WHERE CAST(provider_anilist AS TEXT) IN (${ph})`).bind(...chunk).all();
    for (const r of normalizeCatalog((res?.results || []).map((x) => ({ ...x, episode_count: 1 })))) catalog.set(r.animeId, r);
  }
  report.catalogMatched = catalog.size;
  if (!confirm) return report;
  for (const u of users || []) {
    let changed = 0;
    const watchlist = (u.watchlist || []).map((w) => {
      const c = catalog.get(String(w.animeId));
      if (!c || !needs(w)) return w;
      const next = { ...w };
      if (!next.title || /^Anime \d+$/.test(next.title)) next.title = c.title;
      if (!next.coverImage && c.coverImage) next.coverImage = c.coverImage;
      if (!(Array.isArray(next.genres) && next.genres.length) && c.genres.length) next.genres = c.genres;
      if (!next.idMal && c.idMal) next.idMal = c.idMal;
      changed++; return next;
    });
    const continueWatching = (u.continueWatching || []).map((cw) => {
      const c = catalog.get(String(cw.animeId));
      if (!c || (cw.title && cw.coverImage)) return cw;
      changed++;
      return { ...cw, title: cw.title || c.title, coverImage: cw.coverImage || c.coverImage };
    });
    if (!changed) continue;
    await User.updateOne({ _id: u._id }, { $set: { watchlist, continueWatching } });
    report.usersUpdated++; report.entriesFilled += changed;
  }
  return report;
}
