import { useState, useEffect, useRef, useCallback } from "react";
import { AuthContext } from "../context/AuthContext";
import { getMe, verifyMagicLink, completeAnilistConnect, completeAnilistLogin } from "../services/authService";
import { getWatchlist } from "../services/watchlistService";
import { getProgress } from "../services/progressService";
import { getSettings } from "../services/settingsService";
import { getNotifications } from "../services/notificationService";
import { getCurrentProfileAppearance } from "../utils/profileCustomization";
import { applyTheme } from "../utils/themes";

const mergeSavedAppearance = (userData) => {
  if (!userData) return userData;
  const appearance = getCurrentProfileAppearance(userData);
  return {
    ...userData,
    avatar: appearance.avatar,
    userFrame: appearance.frame,
    userTitle: appearance.title,
  };
};

// Temporary UI-only auth bypass. It is limited to Vite development mode on
// localhost so deployed builds always use the normal authentication flow.
const LOCAL_AUTH_BYPASS = import.meta.env.DEV
  && import.meta.env.VITE_NO_LOCAL_AUTH_BYPASS !== "true"
  && typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname);

const LOCAL_MOCK_USER = {
  id: "local-ui-user",
  _id: "local-ui-user",
  username: "rafsan883",
  profileId: "rafsan883",
  email: "hossainrafsan046@gmail.com",
  displayName: "Rafsan",
  avatar: "",
  role: "user",
  createdAt: "2025-01-01T00:00:00.000Z",
  mana: 0,
  sideCharacterProgress: 0,
};

const CACHED_PROGRESS_PREFIX = "cached_progress";

const getProgressCacheKey = (u) => {
  const uid = u?.id || u?._id || u?.profileId;
  return uid ? `${CACHED_PROGRESS_PREFIX}:${uid}` : CACHED_PROGRESS_PREFIX;
};

const readStoredArray = (key) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const writeCachedServerProgress = (u, list) => {
  if (!Array.isArray(list)) return;
  try {
    localStorage.setItem(getProgressCacheKey(u), JSON.stringify(list));
  } catch (e) {
    console.warn("Failed to cache server progress:", e.message);
  }
};

const removeCachedServerProgress = (u) => {
  try {
    localStorage.removeItem(getProgressCacheKey(u));
  } catch {
    // Ignore storage errors
  }
};

const getInitialProgress = () => {
  if (LOCAL_AUTH_BYPASS) {
    return readStoredArray("guest_watch_history") ?? [];
  }
  try {
    const token = localStorage.getItem("token");
    if (token) {
      const cachedUserRaw = localStorage.getItem("cached_user");
      const cachedUser = cachedUserRaw ? JSON.parse(cachedUserRaw) : null;
      return (cachedUser ? readStoredArray(getProgressCacheKey(cachedUser)) : null)
        ?? readStoredArray(CACHED_PROGRESS_PREFIX)
        ?? [];
    }
  } catch {
    // Fall through to guest history
  }
  return readStoredArray("guest_watch_history") ?? [];
};

export const AuthProvider = ({ children }) => {
  // FIX 3: Instantly restore cached user from localStorage (no flicker on reload)
  const [user, setUser] = useState(() => {
    if (LOCAL_AUTH_BYPASS) {
      try {
        const cached = localStorage.getItem("cached_user");
        return cached ? mergeSavedAppearance(JSON.parse(cached)) : mergeSavedAppearance({ ...LOCAL_MOCK_USER });
      } catch {
        return mergeSavedAppearance({ ...LOCAL_MOCK_USER });
      }
    }

    try {
      const cached = localStorage.getItem("cached_user");
      return cached ? mergeSavedAppearance(JSON.parse(cached)) : null;
    } catch { return null; }
  });
  const [globalWatchlist, setGlobalWatchlist] = useState([]);
  const [globalProgress, setGlobalProgress] = useState(getInitialProgress);
  const [globalSettings, setGlobalSettings] = useState(() => {
    try {
      const cached = localStorage.getItem("cached_settings");
      return cached ? JSON.parse(cached) : null;
    } catch { return null; }
  });
  const [globalNotifications, setGlobalNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  // True once getMe() has settled; before that `user` may be a stale
  // localStorage copy (e.g. an old "(Demo)" display name).
  const [authReady, setAuthReady] = useState(false);
  const [authToast, setAuthToast] = useState(null);
  const skipNextGuestSyncRef = useRef(false);
  const prevUserRef = useRef(user);
  const lastFetchedProgressUidRef = useRef(null);

  const fetchServerProgress = useCallback(async (targetUser, isCancelled = () => false) => {
    const attempt = async () => {
      const progRes = await getProgress();
      if (progRes?.success && Array.isArray(progRes.continueWatching)) {
        return progRes.continueWatching;
      }
      return null;
    };

    try {
      let list = await attempt();
      if (list === null && !isCancelled()) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (isCancelled()) return null;
        list = await attempt();
      }
      if (list !== null && !isCancelled()) {
        setGlobalProgress(list);
        if (targetUser) writeCachedServerProgress(targetUser, list);
      }
      return list;
    } catch (e) {
      console.warn("Progress fetch failed:", e.message);
      return null;
    }
  }, []);

  // Per-user theme (Settings > Theme) wins once settings load; guests keep
  // their localStorage choice applied in main.jsx.
  useEffect(() => {
    if (globalSettings?.theme) applyTheme(globalSettings.theme);
  }, [globalSettings?.theme]);

  // Apply custom theme color if present
  useEffect(() => {
    if (globalSettings?.themeColor) {
      document.documentElement.style.setProperty('--discord-600', globalSettings.themeColor);
      document.documentElement.style.setProperty('--discord-500', globalSettings.themeColor);
      document.documentElement.style.setProperty('--discord-700', globalSettings.themeColor);
      document.documentElement.style.setProperty('--discord-400', globalSettings.themeColor);
      document.documentElement.style.setProperty('--discord-800', globalSettings.themeColor);
      document.documentElement.style.setProperty('--discord-900', globalSettings.themeColor);
      localStorage.setItem("tenzora_theme_color", globalSettings.themeColor);
    } else {
      document.documentElement.style.removeProperty('--discord-600');
      document.documentElement.style.removeProperty('--discord-500');
      document.documentElement.style.removeProperty('--discord-700');
      document.documentElement.style.removeProperty('--discord-400');
      document.documentElement.style.removeProperty('--discord-800');
      document.documentElement.style.removeProperty('--discord-900');
      localStorage.removeItem("tenzora_theme_color");
    }
  }, [globalSettings?.themeColor]);

  const triggerAuthToast = (msg) => {
    setAuthToast(msg);
    setTimeout(() => setAuthToast(null), 4000);
  };

  const fetchNotifications = async () => {
    try {
      const notifRes = await getNotifications();
      if (notifRes?.success) setGlobalNotifications(notifRes.notifications);
    } catch (e) { console.warn("Notifications fetch failed:", e.message); }
  };

  useEffect(() => {
    const initAuth = async () => {
      if (LOCAL_AUTH_BYPASS) {
        // Keep the account pages renderable without contacting the configured
        // remote auth endpoint during local UI development.
        let baseUser = { ...LOCAL_MOCK_USER };
        try {
          const cached = localStorage.getItem("cached_user");
          if (cached) baseUser = { ...baseUser, ...JSON.parse(cached) };
        } catch { /* use default */ }
        setUser(mergeSavedAppearance(baseUser));
        setGlobalWatchlist([]);
        setGlobalProgress([]);
        setGlobalSettings(null);
        setGlobalNotifications([]);
        setLoading(false);
        return;
      }

      // OAuth / magic-link sign-in lands here with the session in the URL
      // fragment (#anilist_token=, #discord_token=, #mal_token=,
      // #magic_token=, or #magic_link= to exchange). Capture it into
      // localStorage and clean the fragment before anything else reads it.
      try {
        const hash = window.location.hash || "";
        const anilistAccessMatch = hash.match(/#anilist_access_token=([^&]+)/);
        if (anilistAccessMatch) {
          const accessToken = decodeURIComponent(anilistAccessMatch[1]);
          const stateMatch = hash.match(/&anilist_state=([^&]+)/);
          const returnedState = stateMatch ? decodeURIComponent(stateMatch[1]) : '';
          const connectState = localStorage.getItem('tz_anilist_connect_state') || '';
          const loginState = localStorage.getItem('tz_anilist_login_state') || '';
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
          try {
            if (connectState && localStorage.getItem("token")) {
              await completeAnilistConnect(accessToken, returnedState || connectState);
              localStorage.removeItem('tz_anilist_connect_state');
              window.location.assign('/settings?success=anilist_connected');
              return;
            }
            if (loginState) {
              const res = await completeAnilistLogin(accessToken, returnedState || loginState);
              localStorage.removeItem('tz_anilist_login_state');
              if (res?.token) {
                localStorage.setItem("token", res.token);
                localStorage.removeItem("cached_user");
              }
            }
          } catch {
            localStorage.removeItem('tz_anilist_connect_state');
            localStorage.removeItem('tz_anilist_login_state');
            setAuthToast("AniList connection could not be completed. Please try again.");
            setTimeout(() => setAuthToast(null), 5000);
          }
        }
        const sessionMatch = hash.match(/#(?:auth|anilist|discord|mal|magic)_token=([^&]+)/);
        const magicMatch = hash.match(/#magic_link=([a-f0-9]{64})/);
        if (sessionMatch || magicMatch) {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }
        if (sessionMatch) {
          localStorage.setItem("token", decodeURIComponent(sessionMatch[1]));
          localStorage.removeItem("cached_user");
        } else if (magicMatch) {
          try {
            const res = await verifyMagicLink(magicMatch[1]);
            if (res?.token) {
              localStorage.setItem("token", res.token);
              localStorage.removeItem("cached_user");
            }
          } catch {
            setAuthToast("That sign-in link has expired or was already used. Request a new one.");
            setTimeout(() => setAuthToast(null), 5000);
          }
        }
        const params = new URLSearchParams(window.location.search);
        const authError = params.get("error");
        if (authError && /^(anilist|discord|mal|magic)_/.test(authError)) {
          params.delete("error");
          const query = params.toString();
          window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
          setAuthToast(authError.endsWith("_not_configured")
            ? "That sign-in option is not set up yet. Please use Google or email."
            : "Sign-in did not finish. Please try again.");
          setTimeout(() => setAuthToast(null), 5000);
        }
      } catch { /* fragment capture must never block normal init */ }

      const token = localStorage.getItem("token");
      if (!token) {
        setUser(null);
        setAuthReady(true);
        setLoading(false);
        return;
      }

      let resolvedUser = null;
      try {
        const cachedRaw = localStorage.getItem("cached_user");
        if (cachedRaw) resolvedUser = mergeSavedAppearance(JSON.parse(cachedRaw));
      } catch { /* ignore malformed cached user */ }

      const restoreGuestSession = () => {
        const cachedUserBeforeClear = resolvedUser;
        localStorage.removeItem("token");
        localStorage.removeItem("cached_user");
        if (cachedUserBeforeClear) removeCachedServerProgress(cachedUserBeforeClear);
        skipNextGuestSyncRef.current = true;
        lastFetchedProgressUidRef.current = null;
        setUser(null);
        setGlobalProgress(readStoredArray("guest_watch_history") ?? []);
        setAuthReady(true);
        setLoading(false);
      };

      // Step 1: Verify token with backend
      try {
        const res = await getMe();
        if (res.success) {
          resolvedUser = mergeSavedAppearance(res.user);
          setUser(resolvedUser);
          setAuthReady(true);
          // Cache user data for instant restore on next visit
          localStorage.setItem("cached_user", JSON.stringify(resolvedUser));
        } else {
          // Backend explicitly said token is bad → clear everything
          restoreGuestSession();
          return; // Don't fetch secondary data with a bad token
        }
      } catch (error) {
        // FIX 1: Only delete token if backend EXPLICITLY returns 401 (token invalid)
        // Network errors, timeouts, cold starts should NOT log the user out
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
          console.warn("Token invalid (401/403), logging out.");
          restoreGuestSession();
          return; // Don't fetch secondary data with an invalid token
        } else {
          // Network error / timeout / cold start — keep user logged in with cached data
          console.warn("Auth check failed (network/timeout), keeping cached session.", error.message);
          setAuthReady(true);
        }
      }

      if (resolvedUser) {
        const cachedServer = readStoredArray(getProgressCacheKey(resolvedUser));
        if (cachedServer) {
          setGlobalProgress((prev) => (Array.isArray(prev) && prev.length > 0 ? prev : cachedServer));
        }
        lastFetchedProgressUidRef.current = resolvedUser.id || resolvedUser._id || resolvedUser.profileId || "authed";
      }

      // FIX 2: Secondary data fetches in separate try-catch blocks
      // Only runs if user is still authenticated (token was valid or network error kept cache)
      try {
        const wlRes = await getWatchlist();
        if (wlRes?.success) setGlobalWatchlist(wlRes.watchlist);
      } catch (e) { console.warn("Watchlist fetch failed on init:", e.message); }

      await fetchServerProgress(resolvedUser);

      try {
        const settRes = await getSettings();
        if (settRes?.success) {
          setGlobalSettings(settRes.settings);
          localStorage.setItem("cached_settings", JSON.stringify(settRes.settings));
        }
      } catch (e) { console.warn("Settings fetch failed on init:", e.message); }

      await fetchNotifications();

      setLoading(false);
    };

    initAuth();
  }, [fetchServerProgress]);

  // Listen for user changes to update progress source
  useEffect(() => {
    if (LOCAL_AUTH_BYPASS) return;

    const prevUser = prevUserRef.current;
    prevUserRef.current = user;

    if (user) {
      const uid = user.id || user._id || user.profileId || "authed";
      if (lastFetchedProgressUidRef.current === uid) return;
      lastFetchedProgressUidRef.current = uid;
      let cancelled = false;
      fetchServerProgress(user, () => cancelled);
      return () => { cancelled = true; };
    } else if (prevUser && !user) {
      // User logged out: restore guest history without overwriting it with []
      lastFetchedProgressUidRef.current = null;
      skipNextGuestSyncRef.current = true;
      const guestHistory = readStoredArray("guest_watch_history") ?? [];
      queueMicrotask(() => setGlobalProgress(guestHistory));
    }
  }, [user, fetchServerProgress]);

  // Sync guest progress to localStorage automatically
  useEffect(() => {
    // We only want to save to localStorage if the user is a confirmed guest
    // (never during init/auth checks, token-present states, or logout races).
    if (loading || user || !globalProgress) return;
    if (skipNextGuestSyncRef.current) {
      skipNextGuestSyncRef.current = false;
      return;
    }
    try {
      if (localStorage.getItem("token")) return;
      const existing = readStoredArray("guest_watch_history");
      if (Array.isArray(globalProgress) && globalProgress.length === 0 && existing && existing.length > 0 && prevUserRef.current) {
        return;
      }
      localStorage.setItem("guest_watch_history", JSON.stringify(globalProgress));
    } catch (e) { console.warn("Failed to save guest watch history:", e); }
  }, [globalProgress, user, loading]);

  // Set up smart polling for notifications every 60 seconds (only when tab is visible)
  useEffect(() => {
    if (!user || LOCAL_AUTH_BYPASS) return;
    const fetchIfVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchNotifications();
      }
    };
    const interval = setInterval(fetchIfVisible, 60000);
    return () => clearInterval(interval);
  }, [user]);

  const loginAuth = async (userData, token) => {
    if (LOCAL_AUTH_BYPASS) {
      setUser(mergeSavedAppearance(userData || { ...LOCAL_MOCK_USER }));
      setLoading(false);
      return;
    }

    localStorage.setItem("token", token);
    const mergedUser = mergeSavedAppearance(userData);
    localStorage.setItem("cached_user", JSON.stringify(mergedUser));
    lastFetchedProgressUidRef.current = mergedUser?.id || mergedUser?._id || mergedUser?.profileId || "authed";
    const cachedServer = readStoredArray(getProgressCacheKey(mergedUser));
    if (cachedServer) setGlobalProgress(cachedServer);
    setUser(mergedUser);
    triggerAuthToast("Welcome back!");
    
    // Fetch data immediately after manual login (each in its own try-catch)
    try {
      const wlRes = await getWatchlist();
      if (wlRes?.success) setGlobalWatchlist(wlRes.watchlist);
    } catch (e) { console.warn("Watchlist fetch failed on login:", e.message); }

    await fetchServerProgress(mergedUser);

    try {
      const settRes = await getSettings();
      if (settRes?.success) setGlobalSettings(settRes.settings);
    } catch (e) { console.warn("Settings fetch failed on login:", e.message); }

    await fetchNotifications();
  };

  const logoutAuth = () => {
    if (LOCAL_AUTH_BYPASS) {
      // The local preview remains authenticated so account pages stay
      // available while they are being styled.
      setUser(mergeSavedAppearance({ ...LOCAL_MOCK_USER }));
      return;
    }

    const currentUser = user;
    localStorage.removeItem("token");
    localStorage.removeItem("cached_user");
    localStorage.removeItem("tenzora_theme_color");
    if (currentUser) removeCachedServerProgress(currentUser);
    skipNextGuestSyncRef.current = true;
    lastFetchedProgressUidRef.current = null;
    setUser(null);
    setGlobalWatchlist([]);
    setGlobalProgress(readStoredArray("guest_watch_history") ?? []);
    setGlobalSettings(null);
    setGlobalNotifications([]);
  };

  const updateUser = (userData) => {
    const mergedUser = mergeSavedAppearance(userData);
    localStorage.setItem("cached_user", JSON.stringify(mergedUser));
    setUser(mergedUser);
  };

  const isAuthenticated = LOCAL_AUTH_BYPASS || Boolean(user);

  return (
    <AuthContext.Provider value={{ user, authReady, isAuthenticated, loginAuth, logoutAuth, updateUser, loading, globalWatchlist, setGlobalWatchlist, globalProgress, setGlobalProgress, globalSettings, setGlobalSettings, globalNotifications, setGlobalNotifications, fetchNotifications, authToast, triggerAuthToast }}>
      {children}
    </AuthContext.Provider>
  );
};
