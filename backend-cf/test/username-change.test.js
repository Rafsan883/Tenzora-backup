import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUsernameChange,
  resolveUsernameChange,
  ensureDemoLabel,
} from '../src/controllers/authController.js';

// Fake account table: usernames are stored lowercase (User model), so an
// exact match on the normalised input is the case-insensitive check.
function existsIn(rows, selfId) {
  return async (username) => rows.some((r) => r.username === username && r._id !== selfId);
}

test('trims and lowercases the new username', () => {
  assert.deepEqual(validateUsernameChange('  New_Handle-9 ', 'rafsan'), {
    ok: true, username: 'new_handle-9', changed: true,
  });
});

test('same username (any case/whitespace) is a no-change, not an error', async () => {
  assert.deepEqual(validateUsernameChange(' Rafsan ', 'rafsan'), {
    ok: true, username: 'rafsan', changed: false,
  });
  // Uniqueness is not even consulted for a no-change save.
  const result = await resolveUsernameChange('rafsan', 'rafsan', async () => {
    throw new Error('must not be called');
  });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
});

test('legacy stored case difference counts as changed so it normalises', () => {
  const result = validateUsernameChange('rafsan', 'Rafsan');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
});

test('rejects empty, too short, too long, spaces and bad characters', () => {
  for (const bad of ['', '   ']) {
    const r = validateUsernameChange(bad, 'rafsan');
    assert.equal(r.ok, false);
    assert.equal(r.status, 400);
    assert.equal(r.code, 'USERNAME_REQUIRED');
  }
  for (const bad of ['ab', 'a'.repeat(33), 'has space', 'dot.name', '@handle', 'bang!', 'বাংলা', 'a/b']) {
    const r = validateUsernameChange(bad, 'rafsan');
    assert.equal(r.ok, false, bad);
    assert.equal(r.status, 400);
    assert.equal(r.code, 'USERNAME_INVALID');
  }
  for (const bad of [undefined, null, 123, {}, ['x']]) {
    assert.equal(validateUsernameChange(bad, 'rafsan').code, 'USERNAME_INVALID');
  }
});

test('accepts boundary lengths and _ / -', () => {
  assert.equal(validateUsernameChange('abc', 'x').ok, true);
  assert.equal(validateUsernameChange('a'.repeat(32), 'x').ok, true);
  assert.equal(validateUsernameChange('a_b-c9', 'x').ok, true);
});

test('taken username is a 409 USERNAME_TAKEN, case-insensitively', async () => {
  const rows = [
    { _id: 1, username: 'rafsan' },
    { _id: 2, username: 'cozal' },
  ];
  const result = await resolveUsernameChange('COZAL', 'rafsan', existsIn(rows, 1));
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.code, 'USERNAME_TAKEN');
});

test('own current username is never "taken" by oneself', async () => {
  const rows = [{ _id: 1, username: 'rafsan' }];
  const result = await resolveUsernameChange('rafsan', 'rafsan', existsIn(rows, 1));
  assert.equal(result.ok, true);
});

test('free username passes; old username is freed after the change', async () => {
  const rows = [
    { _id: 1, username: 'rafsan' },
    { _id: 2, username: 'cozal' },
  ];
  const result = await resolveUsernameChange('brand_new', 'rafsan', existsIn(rows, 1));
  assert.deepEqual(result, { ok: true, username: 'brand_new', changed: true });
  rows[0].username = result.username; // what updateMe saves
  // Someone else can now claim the freed handle.
  const claim = await resolveUsernameChange('rafsan', 'cozal', existsIn(rows, 2));
  assert.equal(claim.ok, true);
  assert.equal(claim.changed, true);
});

test('invalid input never reaches the uniqueness check', async () => {
  const result = await resolveUsernameChange('no spaces!', 'rafsan', async () => {
    throw new Error('must not be called');
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'USERNAME_INVALID');
});

test('demo account changes username freely; (Demo) stays on displayName only', async () => {
  const rows = [{ _id: 2, username: 'cozal' }];
  const user = { _id: 2, isDemoAccount: true, username: 'cozal', displayName: 'Cozal (Demo)' };
  const result = await resolveUsernameChange('NewDemoHandle', user.username, existsIn(rows, 2));
  assert.equal(result.ok, true);
  user.username = result.username;
  ensureDemoLabel(user);
  assert.equal(user.username, 'newdemohandle'); // no suffix on the handle
  assert.equal(user.displayName, 'Cozal (Demo)'); // suffix kept on display name
});
