import test from 'node:test';
import assert from 'node:assert/strict';
import { runAutoComments, createAutoCommentHandler, parseAutoCommentConfig } from '../src/services/autoCommentService.js';

const SECRET = 'x'.repeat(40);
const env = (extra = {}) => ({ AUTO_COMMENTS_ENABLED: 'true', AUTO_COMMENT_SECRET: SECRET, ...extra });

test('flag off: zero deps/DB work (zero DO wake beyond outer worker)', async () => {
  let touched = false;
  const deps = new Proxy({}, { get: () => { touched = true; throw new Error('must not touch'); } });
  const r = await runAutoComments({ env: env({ AUTO_COMMENTS_ENABLED: 'false' }), deps });
  assert.equal(r.reason, 'disabled');
  assert.equal(touched, false);
});

test('jitter skip: no deps/DB work', async () => {
  let touched = false;
  const deps = new Proxy({}, { get: () => { touched = true; throw new Error('must not touch'); } });
  const r = await runAutoComments({ env: env({ AUTO_COMMENT_SKIP_PROBABILITY: '1' }), deps, random: () => 0 });
  // skipProbability capped at 0.95; random 0 always skips
  assert.equal(r.reason, 'jitter_skip');
  assert.equal(touched, false);
});

test('per-run cap bounded even if env asks huge', () => {
  assert.equal(parseAutoCommentConfig(env({ AUTO_COMMENTS_PER_RUN: '9999' })).perRun, 5);
  assert.equal(parseAutoCommentConfig(env()).perRun, 1);
});

test('handler crash isolated: 500 JSON, no throw into app', async () => {
  const handler = createAutoCommentHandler({
    env: env({ AUTO_COMMENT_SKIP_PROBABILITY: '0' }),
    deps: { now: () => new Date(), AutoCommentState: { findOne: () => { throw new Error('mongo down'); } } },
    random: () => 0.99,
  });
  let status; let body;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await handler({ get: (h) => (h === 'x-auto-comment-secret' ? SECRET : ''), headers: {}, body: {} }, res);
  assert.equal(status, 500);
  assert.equal(body.success, false);
});

test('handler flag off: skipped without deps', async () => {
  const handler = createAutoCommentHandler({ env: env({ AUTO_COMMENTS_ENABLED: 'false' }) });
  let body;
  const res = { status() { return this; }, json(b) { body = b; return this; } };
  await handler({ get: (h) => (h === 'x-auto-comment-secret' ? SECRET : ''), headers: {}, body: {} }, res);
  assert.equal(body.reason, 'disabled');
});
