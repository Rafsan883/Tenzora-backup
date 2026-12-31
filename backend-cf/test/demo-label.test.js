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
