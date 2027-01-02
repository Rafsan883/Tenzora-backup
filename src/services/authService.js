import { authApi } from "./api";

// OAuth callback sessions are delivered as an HttpOnly cookie. Keep sending
// cookies on auth requests while the bearer-token path remains compatible.
authApi.defaults.withCredentials = true;

export const login = async (email, password, turnstileToken) => {
  const { data } = await authApi.post("/auth/login", { email, password, turnstileToken });
  return data;
};

export const loginWithGoogle = async (token, turnstileToken) => {
  const { data } = await authApi.post("/auth/google", { token, turnstileToken });
  return data;
};

export const register = async (username, email, password, turnstileToken, confirmPassword) => {
  const { data } = await authApi.post("/auth/register", { username, email, password, confirmPassword, turnstileToken });
  return data;
};

export const getMe = async () => {
  const { data } = await authApi.get("/auth/me");
  return data;
};

export const updateMe = async (profileData, options = {}) => {
  const config = options.timeout ? { timeout: options.timeout } : undefined;
  const { data } = await authApi.put("/auth/me", profileData, config);
  return data;
};

export const forgotPassword = async (email) => {
  const { data } = await authApi.post("/auth/forgot-password", { email });
  return data;
};

export const resetPassword = async (token, password) => {
  const { data } = await authApi.post(`/auth/reset-password/${token}`, { password });
  return data;
};

// OAuth sign-in start (AniList / Discord / MyAnimeList): returns the
// provider authorize URL to redirect to. Throws with the server message
// when the provider is not configured yet.
export const loginWithProvider = async (provider, turnstileToken) => {
  const { data } = await authApi.post(`/auth/${provider}/login`, { turnstileToken });
  // AniList implicit flow returns via URL fragment; keep the state so
  // authStore can finish the sign-in when the token lands back here.
  if (provider === 'anilist' && data.state) localStorage.setItem('tz_anilist_login_state', data.state);
  return data.url;
};

export const loginWithAnilist = (turnstileToken) => loginWithProvider('anilist', turnstileToken);
export const loginWithDiscord = (turnstileToken) => loginWithProvider('discord', turnstileToken);
export const loginWithMal = (turnstileToken) => loginWithProvider('mal', turnstileToken);

export const requestMagicLink = async (email, turnstileToken) => {
  const { data } = await authApi.post("/auth/magic/request", { email, turnstileToken });
  return data;
};

export const verifyMagicLink = async (token) => {
  const { data } = await authApi.post("/auth/magic/verify", { token });
  return data;
};

export const getAnilistAuthUrl = async () => {
  const { data } = await authApi.post('/auth/anilist');
  if (data.state) localStorage.setItem('tz_anilist_connect_state', data.state);
  return data.url;
};

// AniList blocks the backend Worker's IP, so the browser (user IP)
// fetches the Viewer profile and library directly with the implicit
// token, then hands the result to the backend to save.
export const fetchAnilistViewer = async (accessToken) => {
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ query: '{ Viewer { id name avatar { large } } }' }),
  });
  const data = await res.json().catch(() => null);
  const viewer = data?.data?.Viewer;
  if (!viewer?.id) throw new Error('AniList profile could not be loaded.');
  return viewer;
};

export const completeAnilistConnect = async (accessToken, state) => {
  const viewer = await fetchAnilistViewer(accessToken);
  const { data } = await authApi.post('/auth/anilist/complete', { accessToken, state, viewer });
  localStorage.setItem('tz_anilist_access_token', accessToken);
  localStorage.setItem('tz_anilist_id', String(viewer.id));
  return data;
};

export const completeAnilistLogin = async (accessToken, state) => {
  const viewer = await fetchAnilistViewer(accessToken);
  const { data } = await authApi.post('/auth/anilist/complete-login', { accessToken, state, viewer });
  localStorage.setItem('tz_anilist_access_token', accessToken);
  localStorage.setItem('tz_anilist_id', String(viewer.id));
  return data;
};

// Connected accounts (Settings)
export const connectProvider = async (provider) => {
  const { data } = await authApi.post(`/auth/${provider}/connect`);
  return data.url;
};

export const disconnectProvider = async (provider) => {
  const { data } = await authApi.post(`/auth/${provider}/disconnect`);
  return data;
};

export const connectGoogle = async (token) => {
  const { data } = await authApi.post("/auth/google/connect", { token });
  return data;
};

export const disconnectAnilist = async () => {
  const { data } = await authApi.post("/auth/anilist/disconnect");
  localStorage.removeItem('tz_anilist_access_token');
  localStorage.removeItem('tz_anilist_id');
  return data;
};

export const syncAnilist = async () => {
  const accessToken = localStorage.getItem('tz_anilist_access_token');
  const anilistId = Number(localStorage.getItem('tz_anilist_id'));
  if (accessToken && anilistId) {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        query: `query ($userId: Int) { MediaListCollection(userId: $userId, type: ANIME) { lists { status entries { status progress score(format: POINT_10) media { id title { english romaji native } coverImage { extraLarge large } } } } } }`,
        variables: { userId: anilistId },
      }),
    });
    const payload = await res.json().catch(() => null);
    const lists = payload?.data?.MediaListCollection?.lists;
    if (!Array.isArray(lists)) throw new Error('AniList library could not be loaded. Please reconnect AniList in Settings.');
    const { data } = await authApi.post('/auth/anilist/sync-import', { lists });
    return data;
  }
  const { data } = await authApi.post("/auth/anilist/sync");
  return data;
};

export const verifyEmail = async (token) => {
  const { data } = await authApi.post("/auth/email/verify", { token });
  return data;
};

export const resendVerification = async (email) => {
  const { data } = await authApi.post("/auth/email/resend", { email });
  return data;
};
