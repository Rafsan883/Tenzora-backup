import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getProviderConfig,
  buildAuthorizeUrl,
  sanitizeUsernameBase,
  resolveUniqueUsername,
  syntheticProviderEmail,
  hashLoginToken,
  OAUTH_STATE_TTL_MS,
  MAGIC_LINK_TTL_MS,
  connectionStatus,
  countLoginMethods,
  isSyntheticEmail,
  validateAnilistBrowserProfile,
} from '../src/controllers/authController.js';

test('providers are env-gated: no credentials means not configured', () => {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (/^(ANILIST|DISCORD|MAL|MYANIMELIST)_/.test(key)) delete process.env[key];
  }
  try {
    assert.equal(getProviderConfig('anilist', {}).configured, false);
    assert.equal(getProviderConfig('discord', {}).configured, false);
    assert.equal(getProviderConfig('mal', {}).configured, false);
    assert.equal(getProviderConfig('unknown', {}).configured, false);
    // AniList also needs its registered redirect URI.
    assert.equal(getProviderConfig('anilist', { ANILIST_CLIENT_ID: '1', ANILIST_CLIENT_SECRET: 's' }).configured, false);
    assert.equal(getProviderConfig('anilist', {
      ANILIST_CLIENT_ID: '1', ANILIST_CLIENT_SECRET: 's',
      ANILIST_REDIRECT_URI: 'https://tenzora-backend.rafsan3821.workers.dev/auth/anilist/callback',
    }).configured, true);
    // Discord/MAL default to the backend callback URI to register.
    const discord = getProviderConfig('discord', { DISCORD_CLIENT_ID: '2', DISCORD_CLIENT_SECRET: 's' });
    assert.equal(discord.configured, true);
    assert.equal(discord.redirectUri, 'https://tenzora-backend.rafsan3821.workers.dev/auth/discord/callback');
    const mal = getProviderConfig('mal', { MYANIMELIST_CLIENT_ID: '3', MYANIMELIST_CLIENT_SECRET: 's' });
    assert.equal(mal.configured, true);
    assert.equal(mal.redirectUri, 'https://tenzora-backend.rafsan3821.workers.dev/auth/mal/callback');
  } finally {
    process.env = saved;
  }
});

test('authorize URLs carry state, scopes and MAL plain PKCE', () => {
  const anilist = new URL(buildAuthorizeUrl('anilist', {
    clientId: '1', redirectUri: 'https://example.test/auth/anilist/callback', state: 'st',
  }));
  assert.equal(anilist.origin + anilist.pathname, 'https://anilist.co/api/v2/oauth/authorize');
  assert.equal(anilist.searchParams.get('response_type'), 'token'); // implicit: AniList blocks Worker egress
  assert.equal(anilist.searchParams.get('state'), 'st');

  const discord = new URL(buildAuthorizeUrl('discord', {
    clientId: '2', redirectUri: 'https://example.test/auth/discord/callback', state: 'st',
  }));
  assert.equal(discord.origin + discord.pathname, 'https://discord.com/oauth2/authorize');
  assert.equal(discord.searchParams.get('scope'), 'identify email');
  assert.equal(discord.searchParams.get('state'), 'st');

  const mal = new URL(buildAuthorizeUrl('mal', {
    clientId: '3', redirectUri: 'https://example.test/auth/mal/callback', state: 'st', codeChallenge: 'verifier-value',
  }));
  assert.equal(mal.origin + mal.pathname, 'https://myanimelist.net/v1/oauth2/authorize');
  assert.equal(mal.searchParams.get('code_challenge'), 'verifier-value');
  assert.equal(mal.searchParams.get('code_challenge_method'), 'plain');
  assert.equal(mal.searchParams.get('state'), 'st');
});

test('username base sanitising always yields a valid handle seed', () => {
  assert.equal(sanitizeUsernameBase('Rafsan'), 'rafsan');
  assert.equal(sanitizeUsernameBase('Some.User Name!'), 'some_user_name');
  assert.equal(sanitizeUsernameBase('__weeb__'), 'weeb');
  assert.equal(sanitizeUsernameBase('ab', 'anilist'), 'anilistab');
  assert.equal(sanitizeUsernameBase('', 'mal'), 'mal');
  assert.equal(sanitizeUsernameBase('!!!', ''), 'user');
  assert.equal(sanitizeUsernameBase('a'.repeat(40)).length, 24);
  for (const name of ['x', 'a b', 'বাংলা', null, undefined, 123]) {
    assert.match(sanitizeUsernameBase(name, 'discord'), /^[a-z0-9_-]{3,32}$/);
  }
});

test('unique username resolution appends counters within 32 chars', async () => {
  const taken = new Set(['rafsan', 'rafsan2', 'rafsan3']);
  assert.equal(await resolveUniqueUsername('rafsan', async (u) => taken.has(u)), 'rafsan4');
  assert.equal(await resolveUniqueUsername('free_name', async () => false), 'free_name');
  const long = 'a'.repeat(32);
  const resolved = await resolveUniqueUsername(long, async (u) => u === long);
  assert.equal(resolved.length, 32);
  assert.match(resolved, /2$/);
});

test('synthetic emails and token hashing / TTLs', () => {
  assert.equal(syntheticProviderEmail('anilist', 123), 'anilist-123@anilist.tenzora.local');
  assert.equal(syntheticProviderEmail('mal', 456), 'mal-456@mal.tenzora.local');
  assert.match(hashLoginToken('abc'), /^[a-f0-9]{64}$/);
  assert.notEqual(hashLoginToken('abc'), hashLoginToken('abd'));
  assert.equal(OAUTH_STATE_TTL_MS, 10 * 60 * 1000);
  assert.equal(MAGIC_LINK_TTL_MS, 15 * 60 * 1000);
});

test('ANILIST_OAUTH_ENABLED=false gates AniList even with credentials', () => {
  const env = {
    ANILIST_CLIENT_ID: '1', ANILIST_CLIENT_SECRET: 's',
    ANILIST_REDIRECT_URI: 'https://example.test/auth/anilist/callback',
    ANILIST_OAUTH_ENABLED: 'false',
  };
  assert.equal(getProviderConfig('anilist', env).configured, false);
  assert.equal(getProviderConfig('anilist', { ...env, ANILIST_OAUTH_ENABLED: 'true' }).configured, true);
});

test('connection status exposes providers without tokens', () => {
  const status = connectionStatus({
    email: 'rafsan@gmail.com',
    emailVerifiedAt: new Date(),
    anilist: { id: 1, username: 'Rafsan', accessToken: 'secret' },
    discord: { id: '42', username: 'rafsan', accessToken: 'secret' },
  });
  assert.equal(status.google.connected, true);
  assert.equal(status.google.email, 'rafsan@gmail.com');
  assert.equal(status.anilist.connected, true);
  assert.equal(status.anilist.username, 'Rafsan');
  assert.equal(status.discord.connected, true);
  assert.equal(status.mal.connected, false);
  assert.deepEqual(status.email, { address: 'rafsan@gmail.com', verified: true, synthetic: false });
  assert.equal(JSON.stringify(status).includes('secret'), false);

  const synthetic = connectionStatus({ email: 'anilist-9@anilist.tenzora.local', emailVerifiedAt: new Date(), anilist: { id: 9, username: 'x' } });
  assert.equal(synthetic.email.synthetic, true);
  assert.equal(synthetic.email.address, null);
  assert.equal(synthetic.google.connected, false);
  assert.equal(isSyntheticEmail('mal-1@mal.tenzora.local'), true);
  assert.equal(isSyntheticEmail('a@gmail.com'), false);
});

test('last login method counting: synthetic email never counts', () => {
  // AniList-only account with synthetic email: disconnecting AniList -> 0.
  const anilistOnly = { email: 'anilist-9@anilist.tenzora.local', emailVerifiedAt: new Date(), anilist: { id: 9 } };
  assert.equal(countLoginMethods(anilistOnly), 1);
  assert.equal(countLoginMethods(anilistOnly, 'anilist'), 0);
  // Real verified email is a second method.
  const withEmail = { email: 'a@gmail.com', emailVerifiedAt: new Date(), anilist: { id: 9 } };
  assert.equal(countLoginMethods(withEmail, 'anilist'), 1);
  // Unverified email does not count; grandfathered (undefined) does.
  assert.equal(countLoginMethods({ email: 'a@gmail.com', emailVerifiedAt: null, discord: { id: '1' } }, 'discord'), 0);
  assert.equal(countLoginMethods({ email: 'a@gmail.com', discord: { id: '1' } }, 'discord'), 1);
  // Multiple providers.
  const many = { email: 'a@gmail.com', emailVerifiedAt: new Date(), google: { id: 'g' }, discord: { id: '1' }, mal: { id: 2 } };
  assert.equal(countLoginMethods(many), 4);
  assert.equal(countLoginMethods(many, 'google'), 3);
});


test('browser AniList profile validation checks JWT expiry/subject', () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (payload) => `${b64({ alg: 'RS256' })}.${b64(payload)}.signaturepart`;
  const good = validateAnilistBrowserProfile({
    accessToken: jwt({ sub: 42, exp: Math.floor(Date.now() / 1000) + 3600 }),
    viewer: { id: 42, name: 'Rafsan', avatar: { large: 'https://example.test/a.png' } },
  });
  assert.equal(good.id, 42);
  assert.equal(good.username, 'Rafsan');
  assert.equal(validateAnilistBrowserProfile({
    accessToken: jwt({ sub: 99, exp: Math.floor(Date.now() / 1000) + 3600 }),
    viewer: { id: 42, name: 'Rafsan' },
  }), null);
  assert.equal(validateAnilistBrowserProfile({
    accessToken: jwt({ sub: 42, exp: 1 }),
    viewer: { id: 42, name: 'Rafsan' },
  }), null);
  assert.equal(validateAnilistBrowserProfile({ accessToken: 'nope', viewer: { id: 42, name: 'x' } }), null);
});
