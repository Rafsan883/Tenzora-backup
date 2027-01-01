import test from 'node:test';
import assert from 'node:assert/strict';
import { backfillWatchlistMetadata, planDemoProfile } from '../src/services/demoProfileStatsService.js';

const rows = [
  { provider_anilist: 21, provider_mal: 21, title_canonical: 'One Piece', image: 'https://img/op.jpg', genres: '["Action","Adventure"]' },
  { provider_anilist: 20, provider_mal: 20, title_canonical: 'Naruto', image: 'https://img/n.jpg', genres: '["Action"]' },
];
function deps(users) {
  return {
    User: {
      find: () => ({ select: () => ({ limit: () => ({ lean: async () => users }) }) }),
      updateOne: async (filter, update) => {
        const u = users.find((x) => String(x._id) === String(filter._id));
        Object.assign(u, update.$set);
        return { modifiedCount: 1 };
      },
    },
    D1: { prepare: () => ({ bind: (...ids) => ({ all: async () => ({ results: rows.filter((r) => ids.includes(String(r.provider_anilist))) }) }) }) },
  };
}

test('backfill dry-run counts, confirm fills blanks only', async () => {
  const users = [
    { _id: '1', username: 'demo1', isDemoAccount: true, watchlist: [{ animeId: '21', title: 'One Piece', coverImage: 'https://img/op.jpg', status: 'Watching' }], continueWatching: [] },
    { _id: '2', username: 'real1', watchlist: [{ animeId: '20', title: 'Anime 20', status: 'Planning' }, { animeId: '999', title: 'Custom', coverImage: 'x', genres: ['Drama'] }], continueWatching: [{ animeId: '20', episode: 3 }] },
  ];
  const dry = await backfillWatchlistMetadata(deps(users), { confirm: false });
  assert.equal(dry.users, 2); assert.equal(dry.entriesMissing, 2); assert.equal(dry.catalogMatched, 2);
  assert.equal(users[0].watchlist[0].genres, undefined);
  const done = await backfillWatchlistMetadata(deps(users), { confirm: true });
  assert.equal(done.usersUpdated, 2);
  assert.deepEqual(users[0].watchlist[0].genres, ['Action', 'Adventure']);
  assert.equal(users[1].watchlist[0].title, 'Naruto');
  assert.deepEqual(users[1].watchlist[0].genres, ['Action']);
  assert.equal(users[1].watchlist[1].title, 'Custom');
  assert.equal(users[1].continueWatching[0].title, 'Naruto');
  const again = await backfillWatchlistMetadata(deps(users), { confirm: true });
  assert.equal(again.entriesMissing, 0);
});

test('seed plan carries genres', () => {
  const catalog = Array.from({ length: 60 }, (_, i) => ({ animeId: String(100 + i), title: `T${i}`, coverImage: 'c', genres: ['Action'], episodeCount: 12, popularity: 100 - i }));
  const plan = planDemoProfile({ _id: 'x', username: 'x', watchlist: [] }, catalog);
  assert.ok(plan.watchlistAdd.length > 0);
  assert.ok(plan.watchlistAdd.every((w) => Array.isArray(w.genres) && w.genres.length));
});
