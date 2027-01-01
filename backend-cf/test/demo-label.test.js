import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDemoLabel } from '../src/controllers/authController.js';

test('demo admin missing label gets it back, trailing space trimmed', () => {
  const u = { isDemoAccount: true, username: 'rafsan', displayName: 'Rafsan ', role: 'admin' };
  assert.equal(ensureDemoLabel(u), true);
  assert.equal(u.displayName, 'Rafsan (Demo)');
});

test('already labeled is idempotent', () => {
  const u = { isDemoAccount: true, username: 'cozal', displayName: 'Cozal (Demo)' };
  assert.equal(ensureDemoLabel(u), false);
  assert.equal(u.displayName, 'Cozal (Demo)');
});

test('non-demo user untouched', () => {
  const u = { isDemoAccount: false, username: 'real', displayName: 'Real User' };
  assert.equal(ensureDemoLabel(u), false);
  assert.equal(u.displayName, 'Real User');
});

test('missing displayName falls back to username', () => {
  const u = { isDemoAccount: true, username: 'abc', displayName: '' };
  assert.equal(ensureDemoLabel(u), true);
  assert.equal(u.displayName, 'abc (Demo)');
});

import { unmarkMainAdmin, stripDemoSuffix } from '../src/services/unmarkMainAdminService.js';

test('demo account holder can freely change base name; suffix is kept', () => {
  const u = { isDemoAccount: true, username: 'cozal', displayName: 'Brand New Name' };
  ensureDemoLabel(u);
  assert.equal(u.displayName, 'Brand New Name (Demo)');
});

test('real user can set any display name, no suffix added', () => {
  const u = { isDemoAccount: false, username: 'rafsan', displayName: 'Anything At All', role: 'admin' };
  assert.equal(ensureDemoLabel(u), false);
  assert.equal(u.displayName, 'Anything At All');
});

test('stripDemoSuffix only removes the suffix', () => {
  assert.equal(stripDemoSuffix('Rafsan (Demo)'), 'Rafsan');
  assert.equal(stripDemoSuffix('Rafsan'), 'Rafsan');
});

function fakeUsers(rows) {
  return {
    rows,
    async countDocuments(q) { return rows.filter((r) => r.isDemoAccount === q.isDemoAccount).length; },
    find(q) { return { toArray: async () => rows.filter((r) => r.role === q.role) }; },
    async findOne(q) { return rows.find((r) => r.username === q.username) || null; },
    async updateOne(q, u) { const r = rows.find((x) => x._id === q._id); Object.assign(r, u.$set); },
  };
}

test('unmark main admin only; other demo accounts untouched', async () => {
  const rows = [
    { _id: 1, username: 'rafsan', displayName: 'Rafsan (Demo)', role: 'admin', isDemoAccount: true, bio: 'Demo account for TenZora testing.' },
    { _id: 2, username: 'cozal', displayName: 'Cozal (Demo)', role: 'user', isDemoAccount: true, bio: 'Demo account for TenZora testing.' },
  ];
  const users = fakeUsers(rows);
  const dry = await unmarkMainAdmin({ users }, { usernames: ['rafsan', 'cozal'] });
  assert.equal(dry.poolBefore, 2);
  assert.equal(dry.poolAfter, 1);
  assert.deepEqual(dry.refused, [{ username: 'cozal', reason: 'not_admin' }]);
  assert.equal(rows[0].isDemoAccount, true); // dry-run writes nothing
  const applied = await unmarkMainAdmin({ users }, { usernames: ['rafsan'], confirm: true });
  assert.equal(applied.poolAfter, 1);
  assert.equal(rows[0].isDemoAccount, false);
  assert.equal(rows[0].displayName, 'Rafsan');
  assert.equal(rows[0].bio, '');
  assert.equal(rows[1].isDemoAccount, true);
  assert.equal(rows[1].displayName, 'Cozal (Demo)');
});
