// AniList OAuth/GraphQL relay for the Cloudflare backend.
// AniList manually blocks Cloudflare Workers egress IPs, so the Worker
// sends its code exchange / authenticated GraphQL here (Render IP is not
// blocked). Every request must carry an HMAC signature made with the
// shared JWT secret (ANILIST_RELAY_SECRET overrides), a fresh timestamp,
// and only ever talks to fixed AniList endpoints — this is not an open
// proxy. The AniList client secret transits over TLS and is not stored.
import crypto from 'node:crypto';
import axios from 'axios';

const MAX_SKEW_MS = 5 * 60 * 1000;

export function verifyRelaySignature(body, secret) {
  if (!secret || !body || typeof body !== 'object') return false;
  const { sig, ts, ...payload } = body;
  if (typeof sig !== 'string' || !/^[a-f0-9]{64}$/.test(sig)) return false;
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(JSON.stringify({ ...payload, ts }))
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
}

const relaySecret = () => process.env.ANILIST_RELAY_SECRET || process.env.JWT_SECRET || '';

const guard = (req, res) => {
  if (verifyRelaySignature(req.body, relaySecret())) return true;
  res.status(401).json({ success: false, code: 'relay_auth_failed', message: 'Relay authentication failed' });
  return false;
};

// AniList authorization codes are long encrypted strings (well over 512
// chars); a 512 cap rejected every real code as "Missing exchange fields".
export function isValidExchangeBody(body) {
  const { clientId, clientSecret, redirectUri, code } = body || {};
  return Boolean(clientId && clientSecret && redirectUri
    && typeof code === 'string' && code && code.length <= 8192);
}

export const relayAnilistExchange = async (req, res) => {
  if (!guard(req, res)) return;
  const { clientId, clientSecret, redirectUri, code } = req.body || {};
  if (!isValidExchangeBody(req.body)) {
    console.error('ANILIST RELAY EXCHANGE REJECTED:', {
      hasClientId: Boolean(clientId),
      hasClientSecret: Boolean(clientSecret),
      hasRedirectUri: Boolean(redirectUri),
      codeLength: typeof code === 'string' ? code.length : null,
    });
    return res.status(400).json({ success: false, message: 'Missing exchange fields' });
  }
  try {
    const tokenResponse = await axios.post('https://anilist.co/api/v2/oauth/token', {
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    }, { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: 20000 });
    const accessToken = tokenResponse.data?.access_token;
    if (!accessToken) return res.status(502).json({ success: false, message: 'AniList token missing' });
    const userResponse = await axios.post('https://graphql.anilist.co', {
      query: 'query { Viewer { id name avatar { large } } }',
    }, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'Content-Type': 'application/json' }, timeout: 20000 });
    const viewer = userResponse.data?.data?.Viewer;
    if (!viewer?.id) return res.status(502).json({ success: false, message: 'AniList profile missing' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, accessToken, viewer });
  } catch (error) {
    console.error('ANILIST RELAY EXCHANGE ERROR:', error.response?.status, error.response?.data?.error || error.message);
    return res.status(502).json({ success: false, message: 'AniList exchange failed' });
  }
};

export const relayAnilistGraphql = async (req, res) => {
  if (!guard(req, res)) return;
  const { accessToken, query, variables } = req.body || {};
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 4000
    || typeof query !== 'string' || !query || query.length > 8000) {
    return res.status(400).json({ success: false, message: 'Missing GraphQL fields' });
  }
  try {
    const response = await axios.post('https://graphql.anilist.co', {
      query,
      variables: variables && typeof variables === 'object' ? variables : {},
    }, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'Content-Type': 'application/json' }, timeout: 20000 });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(response.data);
  } catch (error) {
    console.error('ANILIST RELAY GRAPHQL ERROR:', error.response?.status, error.message);
    return res.status(502).json({ success: false, message: 'AniList GraphQL failed' });
  }
};
