import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planDemoProfile, planDailyAdvance, seedDemoStats, dailyDemoStats, verifyDemoStats, demoStatsDryRun,
} from '../src/services/demoProfileStatsService.js';

const catalog = Array.from({ length: 120 }, (_, i) => ({
  animeId: String(1000 + i), title: `Anime ${i}`, coverImage: `https://img/${i}.jpg`,
  genres: [['Action'], ['Comedy'], ['Drama'], ['Fantasy']][i % 4],
  episodeCount: [12, 24, 13, 51][i % 4], averageScore: 70 + (i % 25), popularity: 100000 - i * 500,
}));

function fakeDeps(users) {
  const progress = [];
  const applySet = (obj, set) => {
    for (const [k, v] of Object.entries(set || {})) {
      const parts = k.split('.');
      let cur = obj;
      for (const p of parts.slice(0, -1)) { cur[p] = cur[p] || {}; cur = cur[p]; }
      cur[parts.at(-1)] = v;
    }
  };
  const matches = (u, filter) => Object.entries(filter).every(([k, v]) => {
    if (k === '_id') return String(u._id) === String(v);
    const val = k.split('.').reduce((o, p) => o?.[p], u);
    if (v && typeof v === 'object' && '$ne' in v) return val !== v.$ne;
    return val === v;
  });
  return {
    progress, catalog,
    now: () => new Date('2027-01-01T00:00:00Z'),
    User: {
      find: (filter) => {
        const rows = users.filter((u) => matches(u, filter));
        return { select: () => ({ limit: () => ({ lean: async () => rows }) }) };
      },
      updateOne: async (filter, update) => {
        const u = users.find((x) => matches(x, filter));
        if (!u) return { modifiedCount: 0 };
        applySet(u, update.$set);
        return { modifiedCount: 1 };
      },
    },
    Progress: {
      bulkWrite: async (ops) => {
        for (const op of ops) {
          const { filter, update } = op.updateOne;
          let row = progress.find((p) => String(p.user) === String(filter.user) && p.animeId === filter.animeId);
          if (!row) { row = { user: filter.user, animeId: filter.animeId, episode: 0 }; progress.push(row); }
          const set = { ...update[0].$set };
          const ep = set.episode?.$max ? Math.max(row.episode || 0, set.episode.$max[1]) : set.episode;
          delete set.episode;
          applySet(row, set); row.episode = ep;
        }
        return { modifiedCount: ops.length };
      },
      updateOne: async (filter, update) => {
        let row = progress.find((p) => String(p.user) === String(filter.user) && p.animeId === filter.animeId);
        if (!row) { row = { user: filter.user, animeId: filter.animeId, episode: 0 }; progress.push(row); }
        const set = { ...update[0].$set };
        const ep = set.episode?.$max ? Math.max(row.episode || 0, set.episode.$max[1]) : set.episode;
        delete set.episode;
        applySet(row, set); row.episode = ep;
        return { modifiedCount: 1 };
      },
      countDocuments: async () => progress.filter((p) => p.demoProfile?.seeded).length,
      aggregate: async () => [{ n: new Set(progress.map((p) => String(p.user))).size }],
    },
  };
}

const mkUsers = (n) => Array.from({ length: n }, (_, i) => ({
  _id: `u${i}`, username: i === 0 ? 'cozal' : `demo${i}`, displayName: `User ${i} (Demo)`,
  isDemoAccount: true, watchlist: [], continueWatching: [], mana: 0,
}));

test('plan is deterministic and realistic', () => {
  const u = mkUsers(1)[0];
  const a = planDemoProfile(u, catalog, new Date('2027-01-01T00:00:00Z'));
  const b = planDemoProfile(u, catalog, new Date('2027-01-01T00:00:00Z'));
  assert.deepEqual(a.watchlistAdd.map((w) => w.animeId), b.watchlistAdd.map((w) => w.animeId));
  assert.ok(a.watchlistAdd.length >= 10 && a.watchlistAdd.length <= 120);
  assert.ok(a.progress.length > 5);
  assert.ok(a.manaTarget >= 140);
  assert.ok(a.watchlistAdd.every((w) => w.progress <= (w._epTotal || 9999)));
});

test('seed all, idempotent re-seed, verify passes', async () => {
  const users = mkUsers(20);
  users[1].watchlist = [{ animeId: '1000', title: 'Anime 0', status: 'Watching', progress: 3, score: 8 }];
  users[1].mana = 999999; // never reduced
  const deps = fakeDeps(users);
  const dry = await demoStatsDryRun(deps);
  assert.equal(dry.demoUsers, 20);
  assert.equal(dry.needSeed, 20);
  const first = await seedDemoStats(deps, { limit: 64, expectedTotal: 20 });
  assert.equal(first.seeded, 20);
  assert.equal(first.remaining, 0);
  assert.ok(users.every((u) => u.watchlist.length >= 10 && u.mana > 0));
  assert.equal(users[1].mana, 999999);
  assert.ok(users[1].watchlist.some((w) => w.animeId === '1000' && w.progress === 3));
  const progressAfterFirst = deps.progress.length;
  const second = await seedDemoStats(deps, { limit: 64, expectedTotal: 20 });
  assert.equal(second.seeded, 0);
  assert.equal(deps.progress.length, progressAfterFirst);
  const verify = await verifyDemoStats(deps, { username: 'cozal' });
  assert.equal(verify.failingCount, 0);
  assert.equal(verify.progressUsers, 20);
  assert.ok(verify.sample.watchlist >= 10);
});

test('seed aborts on expected total mismatch and tiny catalog', async () => {
  const deps = fakeDeps(mkUsers(3));
  assert.equal((await seedDemoStats(deps, { expectedTotal: 383 })).aborted, true);
  const tiny = { ...fakeDeps(mkUsers(3)), catalog: catalog.slice(0, 5) };
  assert.equal((await seedDemoStats(tiny, {})).reason, 'catalog_too_small');
});

test('daily advance is idempotent per day', async () => {
  const users = mkUsers(20);
  const deps = fakeDeps(users);
  await seedDemoStats(deps, { limit: 64 });
  // Move to next Dhaka day: seed claimed 2027-01-01 (UTC 00:00 = Dhaka 06:00 same day)
  deps.now = () => new Date('2027-01-02T00:00:00Z');
  const manaBefore = users.map((u) => u.mana);
  const day1 = await dailyDemoStats(deps, { limit: 128 });
  assert.equal(day1.active + day1.inactive, 20);
  assert.equal(day1.remaining, 0);
  const manaAfter = users.map((u) => u.mana);
  assert.ok(manaAfter.every((m, i) => m >= manaBefore[i]));
  const again = await dailyDemoStats(deps, { limit: 128 });
  assert.equal(again.dueBefore, 0);
  assert.deepEqual(users.map((u) => u.mana), manaAfter);
});

test('daily plan never exceeds episode count', () => {
  const user = {
    _id: 'ux', username: 'x', mana: 100, manaStreakDays: 2,
    watchlist: [{ animeId: '1000', title: 'Anime 0', status: 'Watching', progress: 11, score: 0 }],
    demoProfileStats: { lastActiveDay: '2027-01-01' },
  };
  for (let d = 2; d < 32; d++) {
    const plan = planDailyAdvance(user, catalog, `2027-01-${String(d).padStart(2, '0')}`);
    if (plan.advanced) assert.ok(plan.advanced.episode <= 12);
  }
});
