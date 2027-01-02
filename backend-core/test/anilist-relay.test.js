import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyRelaySignature } from '../src/controllers/anilistRelayController.js';

const sign = (secret, payload) => crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');

test('relay signature verifies fresh signed payload only', () => {
  const payload = { code: 'abc', clientId: '1', ts: Date.now() };
  const body = { ...payload, sig: sign('s3cret', payload) };
  assert.equal(verifyRelaySignature(body, 's3cret'), true);
  assert.equal(verifyRelaySignature(body, 'wrong'), false);
  assert.equal(verifyRelaySignature({ ...body, code: 'tampered' }, 's3cret'), false);
  const old = { code: 'abc', ts: Date.now() - 10 * 60 * 1000 };
  assert.equal(verifyRelaySignature({ ...old, sig: sign('s3cret', old) }, 's3cret'), false);
  assert.equal(verifyRelaySignature(body, ''), false);
});
