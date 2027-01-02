// AniList manually blocks Cloudflare Workers egress IPs (403), and this
// AniList client rejects the implicit grant (unsupported_grant_type), so
// the authorization-code exchange and authenticated GraphQL calls go
// through the Render cold-backup backend (non-Cloudflare IP) as a relay.
// Requests are HMAC-signed with the shared JWT secret (both backends hold
// it; ANILIST_RELAY_SECRET overrides). The AniList client secret only
// transits server-to-server over TLS and is never stored on Render.
import crypto from 'node:crypto';
import axios from 'axios';

export const DEFAULT_ANILIST_RELAY_URL = 'https://anixo-mhz5.onrender.com';

const envFirst = (env, names) => {
  for (const name of names) {
    const value = env?.[name] || process.env[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

export function getAnilistRelayConfig(env = {}) {
  return {
    url: (envFirst(env, ['ANILIST_RELAY_URL', 'RENDER_BACKEND_URL']) || DEFAULT_ANILIST_RELAY_URL).replace(/\/+$/, ''),
    secret: envFirst(env, ['ANILIST_RELAY_SECRET', 'JWT_SECRET']),
  };
}

export function signRelayPayload(secret, payload) {
  return crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
}

async function relayPost(env, path, payload, timeout = 60000) {
  const { url, secret } = getAnilistRelayConfig(env);
  if (!secret) throw new Error('AniList relay secret is not configured');
  const body = { ...payload, ts: Date.now() };
  body.sig = signRelayPayload(secret, body);
  // Render free tier cold-starts (~50s); the long timeout covers wake-up.
  const response = await axios.post(`${url}${path}`, body, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    timeout,
  });
  return response.data;
}

// Exchange an authorization code via the relay. Returns
// { accessToken, viewer: { id, name, avatar } }.
export async function relayAnilistExchange(env, { clientId, clientSecret, redirectUri, code }) {
  const data = await relayPost(env, '/auth/anilist/relay-exchange', {
    clientId, clientSecret, redirectUri, code,
  });
  if (!data?.accessToken || !data?.viewer?.id) throw new Error('AniList relay exchange failed');
  return data;
}

// Authenticated AniList GraphQL via the relay. Returns response data.
export async function relayAnilistGraphql(env, { accessToken, query, variables }) {
  const data = await relayPost(env, '/auth/anilist/relay-graphql', {
    accessToken, query, variables: variables || {},
  });
  if (!data || typeof data !== 'object') throw new Error('AniList relay GraphQL failed');
  return data;
}
