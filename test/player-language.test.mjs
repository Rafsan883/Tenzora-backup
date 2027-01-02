import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPlayerLang } from '../src/utils/playerLanguage.js';

test('Always Dub on (videoLanguage Dub) defaults to dub', () => {
  assert.equal(defaultPlayerLang({ videoLanguage: 'Dub' }), 'dub');
});
test('Always Dub off defaults to sub', () => {
  assert.equal(defaultPlayerLang({ videoLanguage: 'Any' }), 'sub');
  assert.equal(defaultPlayerLang({ videoLanguage: 'Soft Sub' }), 'sub');
  assert.equal(defaultPlayerLang({}), 'sub');
  assert.equal(defaultPlayerLang(null), 'sub');
  assert.equal(defaultPlayerLang(undefined), 'sub');
});
