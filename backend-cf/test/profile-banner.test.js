import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateProfileBanner } from '../src/utils/profileBanner.js';

test('null banner means automatic', () => {
  assert.deepEqual(validateProfileBanner(null), { ok: true, banner: null });
});

test('catalog banner accepted and trimmed', () => {
  const result = validateProfileBanner({
    animeId: 21,
    title: '  One Piece  ',
    image: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/21.jpg',
  });
  assert.equal(result.ok, true);
  assert.equal(result.banner.animeId, '21');
  assert.equal(result.banner.title, 'One Piece');
});

test('custom https URL accepted, http and junk rejected', () => {
  assert.equal(validateProfileBanner({ image: 'https://example.com/b.jpg' }).ok, true);
  assert.equal(validateProfileBanner({ image: 'http://example.com/b.jpg' }).ok, false);
  assert.equal(validateProfileBanner({ image: 'javascript:alert(1)' }).ok, false);
  assert.equal(validateProfileBanner({ image: 'https://example.com/" onerror="x' }).ok, false);
  assert.equal(validateProfileBanner('https://example.com/b.jpg').ok, false);
  assert.equal(validateProfileBanner({}).ok, false);
});

test('small uploaded data URL accepted, oversized rejected', () => {
  const small = `data:image/jpeg;base64,${'A'.repeat(1000)}`;
  assert.equal(validateProfileBanner({ title: 'Uploaded banner', image: small }).ok, true);
  const huge = `data:image/jpeg;base64,${'A'.repeat(400000)}`;
  assert.equal(validateProfileBanner({ image: huge }).ok, false);
  assert.equal(validateProfileBanner({ image: 'data:text/html;base64,PHNjcmlwdD4=' }).ok, false);
});

import { validateAvatar } from '../src/utils/profileBanner.js';

test('avatar: built-in path, https URL and small upload accepted', () => {
  assert.equal(validateAvatar('/avatars/bleach/img_1.jpg').ok, true);
  assert.equal(validateAvatar('https://example.com/a.jpg').ok, true);
  assert.equal(validateAvatar(`data:image/jpeg;base64,${'A'.repeat(1000)}`).ok, true);
  assert.deepEqual(validateAvatar(''), { ok: true, avatar: '' });
});

test('avatar: junk and oversized upload rejected', () => {
  assert.equal(validateAvatar('http://example.com/a.jpg').ok, false);
  assert.equal(validateAvatar('javascript:alert(1)').ok, false);
  assert.equal(validateAvatar(`data:image/jpeg;base64,${'A'.repeat(120001)}`).ok, false);
  assert.equal(validateAvatar(42).ok, false);
});
