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
  return data.url;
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
  return data;
};

export const syncAnilist = async () => {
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
