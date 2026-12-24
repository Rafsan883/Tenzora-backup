import { useState, useEffect, useRef } from "react";
import { ANILIST_URL } from '../services/api';
import { namedServer, DEFAULT_SERVER_CHAIN } from '../constants/servers';

const CHAIN_CHECK_TIMEOUT_MS = 8000;

function getNativeEndpoint(named) {
  const raw = named ? import.meta.env[named.endpointEnv] : import.meta.env.VITE_ANIKO_SERVER_API;
  return typeof raw === "string" ? raw.trim() : "";
}

async function resolveAnilistIdForServer({ id, anime, isMal, activeServer, signal }) {
  let resolvedAnilistId = anime?.anilistId || (!anime?.isMAL && !isMal ? anime?.id || id : null);
  if (!resolvedAnilistId && ([1, 4, 5, 6, 7].includes(activeServer) || namedServer(activeServer))) {
    const mapping = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        query: 'query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }',
        variables: { idMal: Number(anime?.idMal || id) },
      }),
    });
    if (!mapping.ok) throw new Error('Could not map this MAL title to AniList. Try the MAL server.');
    const data = await mapping.json();
    resolvedAnilistId = data.data?.Media?.id || null;
  }
  return resolvedAnilistId;
}

async function fetchNativeServerStream({ activeServer, anilistId, langParam, activeEpisode, isWatch2GetherMode, signal }) {
  const named = namedServer(activeServer);
  const anikoBase = getNativeEndpoint(named);
  if (!anilistId || !anikoBase) {
    return {
      ok: false,
      reason: 'missing_config',
      error: named
        ? `AniList ID or ${named.endpointEnv} missing for ${named.label}.`
        : "AniList ID or Server Config missing for Server 1.",
    };
  }

  const mode = isWatch2GetherMode ? 'hls' : 'embed';
  const res = await fetch(`${anikoBase}/api/watch/${anilistId}/${langParam}/${activeEpisode}?mode=${mode}`, { signal });
  if (!res.ok) {
    if (res.status === 404) {
      return {
        ok: false,
        reason: 'not_found',
        error: named
          ? `No streams found on ${named.label} for this episode.`
          : "No streams found on Server 1 for this episode.",
      };
    }
    throw new Error(named ? `${named.label} API failed` : "Aniko API failed");
  }
  const json = await res.json();
  const key = Object.keys(json)[0];
  const data = json[key];

  if (data && data.streams && data.streams.length > 0) {
    const availableStreams = isWatch2GetherMode
      ? data.streams.filter(stream => ['hls', 'mp4'].includes(stream.type))
      : [...data.streams].sort((a, b) => Number(b.type === 'embed') - Number(a.type === 'embed'));
    if (!availableStreams.length) {
      return {
        ok: false,
        reason: 'not_found',
        error: 'This episode has no native stream available for Watch2Gether.',
      };
    }
    const hlsStream = availableStreams.find(s => s.type === "hls" || s.url.includes('.m3u8')) || availableStreams[0];

    const apiSkipTimes = {};
    if (data.intro && data.intro.end > 0) {
      apiSkipTimes.op = [data.intro.start, data.intro.end];
    }
    if (data.outro && data.outro.end > 0) {
      apiSkipTimes.ed = [data.outro.start, data.outro.end];
    }
    const hasSkipData = Object.keys(apiSkipTimes).length > 0;

    return {
      ok: true,
      streamData: {
        server_name: named ? named.label : "SERVER 1 (Aniko)",
        ...(named ? { endpointBase: anikoBase } : {}),
        lang: langParam,
        sources: [{ url: hlsStream.url, type: hlsStream.type }],
        subtitles: data.subtitles || [],
        all_streams: availableStreams,
        ...(hasSkipData ? { skipTimes: apiSkipTimes } : {}),
      },
      url: hlsStream.url,
    };
  }

  return {
    ok: false,
    reason: 'not_found',
    error: named
      ? `No streams found on ${named.label} for this episode.`
      : "No streams found on Server 1 for this episode.",
  };
}

function checkClassicServerAvailable(serverId, { id, anime, isMal, resolvedAnilistId }) {
  if (serverId === 2) {
    return Boolean(anime?.idMal || isMal || anime?.id || id);
  }
  if (serverId === 3) {
    return Boolean(resolvedAnilistId || anime?.idMal || isMal);
  }
  if ([4, 5, 6].includes(serverId)) {
    return Boolean(resolvedAnilistId);
  }
  return false;
}

/**
 * Resolve which server should start playback for (anime, episode, lang).
 * If preferredServer is passed (episode/language change), check it first and
 * stay on it if available. Otherwise walk DEFAULT_SERVER_CHAIN from the top.
 * Stops at the first available server. Unset endpoints / errors skip silently.
 */
export async function resolveServerChain({
  id,
  anime,
  isMal,
  activeEpisode,
  playerLang,
  isWatch2GetherMode = false,
  preferredServer = null,
  timeoutMs = CHAIN_CHECK_TIMEOUT_MS,
  signal,
}) {
  const langParam = playerLang.toLowerCase() === "dub" ? "dub" : "sub";
  const candidates = preferredServer != null
    ? [preferredServer, ...DEFAULT_SERVER_CHAIN.filter((s) => s !== preferredServer)]
    : DEFAULT_SERVER_CHAIN;

  let cachedAnilistId = anime?.anilistId || (!anime?.isMAL && !isMal ? anime?.id || id : null);
  let anilistLookupTried = Boolean(cachedAnilistId);

  const ensureAnilistId = async (serverId, checkSignal) => {
    if (cachedAnilistId) return cachedAnilistId;
    if (anilistLookupTried) return null;
    if (!([1, 4, 5, 6, 7].includes(serverId) || namedServer(serverId))) return null;
    anilistLookupTried = true;
    try {
      cachedAnilistId = await resolveAnilistIdForServer({ id, anime, isMal, activeServer: serverId, signal: checkSignal });
      return cachedAnilistId;
    } catch {
      return null;
    }
  };

  for (const candidate of candidates) {
    if (signal?.aborted) return null;
    const named = namedServer(candidate);
    if (candidate === 1 || named) {
      if (!getNativeEndpoint(named)) continue;
      const checkSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      try {
        const anilistId = await ensureAnilistId(candidate, checkSignal);
        if (signal?.aborted) return null;
        if (!anilistId) continue;
        const result = await fetchNativeServerStream({
          activeServer: candidate,
          anilistId,
          langParam,
          activeEpisode,
          isWatch2GetherMode,
          signal: checkSignal,
        });
        if (signal?.aborted) return null;
        if (result.ok) {
          return {
            server: candidate,
            prefetched: { streamData: result.streamData, url: result.url, lang: langParam, episode: activeEpisode },
            exhausted: false,
          };
        }
      } catch {
        if (signal?.aborted) return null;
        continue;
      }
      continue;
    }

    if (candidate === 7) {
      if (!getNativeEndpoint(null)) continue;
      return { server: candidate, prefetched: null, exhausted: false };
    }

    if (checkClassicServerAvailable(candidate, { id, anime, isMal, resolvedAnilistId: cachedAnilistId })) {
      return { server: candidate, prefetched: null, exhausted: false };
    }
  }

  return {
    server: DEFAULT_SERVER_CHAIN[DEFAULT_SERVER_CHAIN.length - 1],
    prefetched: null,
    exhausted: true,
  };
}

/**
 * useStreamFetch
 * Fetches the stream iframe URL based on active episode, language, and server.
 * Supports 5 servers: Megaplay (MAL), Megaplay (AniList), Tryembed, Vidnest, Anineko.
 * Manages streamUrl, streamData, loading, error, and iframe loaded states.
 */
export function useStreamFetch({
  id,
  anime,
  activeEpisode,
  playerLang,
  activeServer,
  autoPlay,
  autoNext,
  setPageLoading,
  isMal,
  initialTime = 0,
  isWatch2GetherMode = false,
  isResolvingServer = false,
  prefetchedStream = null,
}) {
  const animeObjId = anime?.id;
  const animeIdMal = anime?.idMal;
  const animeIsMal = anime?.isMAL;
  const animeAnilistId = anime?.anilistId;
  const [streamUrl, setStreamUrl] = useState("");
  const [streamData, setStreamData] = useState(null);
  const [streamLoading, setStreamLoading] = useState(true);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  // Keep autoPlay/autoNext in refs so the fetch effect always reads latest values
  // without triggering a re-fetch when they change
  const autoPlayRef = useRef(autoPlay);
  const autoNextRef = useRef(autoNext);
  useEffect(() => { autoPlayRef.current = autoPlay; }, [autoPlay]);
  useEffect(() => { autoNextRef.current = autoNext; }, [autoNext]);

  // Sync global page loader with iframe loading
  useEffect(() => {
    if (
      iframeLoaded ||
      fetchError ||
      (streamUrl && streamData && !streamData.iframe_url && !streamLoading)
    ) {
      setTimeout(() => setPageLoading(false), 0);
    }
  }, [iframeLoaded, fetchError, streamUrl, streamData, streamLoading, setPageLoading]);

  // Clean up loading state on unmount
  useEffect(() => {
    return () => setPageLoading(false);
  }, [setPageLoading]);

  // Reset iframe loading state whenever the URL changes
  useEffect(() => {
    setTimeout(() => {
      if (streamUrl) {
        setIframeLoaded(false);
      } else {
        setIframeLoaded(true);
      }
    }, 0);
  }, [streamUrl]);

  // ── Main stream fetch logic ──
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]);

    const fetchStream = async () => {
      if (cancelled) return;

      if (isResolvingServer || activeServer == null) {
        setStreamLoading(true);
        setPageLoading(true);
        setFetchError(null);
        setStreamUrl("");
        setStreamData(null);
        setIframeLoaded(false);
        return;
      }

      console.info(
        `[Player] Fetching stream: Episode ${activeEpisode}, Lang: ${playerLang}, Server: ${activeServer}`
      );

      setStreamLoading(true);
      setPageLoading(true);
      setFetchError(null);
      setStreamUrl("");
      setStreamData(null);
      setIframeLoaded(false);

      // Force a tiny delay to ensure the iframe is completely destroyed in the DOM
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (cancelled) return;

      try {
        let url = "";
        const langParam = playerLang.toLowerCase() === "dub" ? "dub" : "sub";
        const cached = prefetchedStream;
        if (
          cached &&
          cached.server === activeServer &&
          cached.episode === activeEpisode &&
          cached.lang === langParam &&
          String(cached.id) === String(id)
        ) {
          setStreamData(cached.streamData);
          url = cached.url;
        } else {
          const resolvedAnilistId = await resolveAnilistIdForServer({
            id,
            anime: { id: animeObjId, idMal: animeIdMal, isMAL: animeIsMal, anilistId: animeAnilistId },
            isMal,
            activeServer,
            signal,
          });
          if (cancelled) return;

          // --- SERVER 1 + NAKAMA NAMED SERVERS: same native HLS code path ---
          // Named servers use the identical contract as Server 1:
          // GET {endpoint}/api/watch/{anilistId}/{sub|dub}/{episode}?mode=hls|embed
          // -> { <key>: { streams:[{url,type,referer?}], subtitles:[], intro, outro } }
          if (activeServer === 1 || namedServer(activeServer)) {
            const result = await fetchNativeServerStream({
              activeServer,
              anilistId: resolvedAnilistId,
              langParam,
              activeEpisode,
              isWatch2GetherMode,
              signal,
            });
            if (cancelled) return;
            if (result.ok) {
              setStreamData(result.streamData);
              url = result.url;
            } else {
              setFetchError(result.error);
            }
          }

        // --- SERVER 2: MEGAPLAY (MAL ID) ---
        else if (activeServer === 2) {
          const langParam =
            playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const megaBase =
            import.meta.env.VITE_MEGAPLAY_URL || "https://megaplay.buzz";

          if (animeIdMal || isMal) {
            const malId = animeIdMal || id;
            url = `${megaBase}/stream/mal/${malId}/${activeEpisode}/${langParam}`;
            setStreamData({ server_name: "SERVER 2 (MAL)", lang: langParam });
          } else if (animeObjId || !isMal) {
            const anilistId = animeObjId || id;
            url = `${megaBase}/stream/ani/${anilistId}/${activeEpisode}/${langParam}`;
            setStreamData({
              server_name: "SERVER 2 (AniList-Fallback)",
              lang: langParam,
            });
          } else {
            setFetchError("Stream ID not found. Try another server.");
          }
        }

        // --- SERVER 3: MEGAPLAY (AniList ID) ---
        else if (activeServer === 3) {
          const langParam =
            playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const megaBase =
            import.meta.env.VITE_MEGAPLAY_URL || "https://megaplay.buzz";

          const anilistId = resolvedAnilistId;

          if (anilistId) {
            url = `${megaBase}/stream/ani/${anilistId}/${activeEpisode}/${langParam}`;
            setStreamData({
              server_name: "SERVER 3 (AniList)",
              lang: langParam,
            });
          } else if (animeIdMal || isMal) {
            const malId = animeIdMal || id;
            url = `${megaBase}/stream/mal/${malId}/${activeEpisode}/${langParam}`;
            setStreamData({
              server_name: "SERVER 3 (MAL-Fallback)",
              lang: langParam,
            });
          } else {
            setFetchError("Stream ID not found. Try another server.");
          }
        }

        // --- SERVER 4: VIDNEST (AniList ID - Embed Anime) ---
        else if (activeServer === 4) {
          const langParam =
            playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const anilistId = resolvedAnilistId;

          if (anilistId) {
            url = `https://vidnest.fun/anime/${anilistId}/${activeEpisode}/${langParam}`;
            setStreamData({
              server_name: "SERVER 4 (Vidnest)",
              lang: langParam,
            });
          } else {
            setFetchError(
              "AniList ID is required for Server 4. Try another server."
            );
          }
        }

        // --- SERVER 5: TRYEMBED (AniList ID) ---
        else if (activeServer === 5) {
          const langParam =
            playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const anilistId = resolvedAnilistId;

          if (anilistId) {
            const queryParams = [];
            if (autoPlayRef.current) {
              queryParams.push("autoplay=true");
            }
            queryParams.push("autoSkip=false");
            queryParams.push(`autoNext=${autoNextRef.current}`);
            queryParams.push("lang-type=false");

            if (initialTime && initialTime > 0) {
              queryParams.push(`startAt=${Math.floor(initialTime)}`);
            }

            const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
            url = `https://tryembed.us.cc/embed/anime/${anilistId}/${activeEpisode}/${langParam}${queryString}`;

            setStreamData({
              server_name: "SERVER 5 (Tryembed)",
              lang: langParam,
            });
          } else {
            setFetchError(
              "AniList ID is required for Server 5. Try another server."
            );
          }
        }

        // --- SERVER 6: TENZORA EMBED (iframe) ---
        else if (activeServer === 6) {
          const langParam = playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const anilistId = resolvedAnilistId;

          if (anilistId) {
            url = `https://anixo.buzz/embed/ani/${anilistId}/${activeEpisode}/${langParam}?autoplay=${autoPlayRef.current ? '1' : '0'}&autonext=${autoNextRef.current ? '1' : '0'}`;
            setStreamData({
              server_name: "SERVER 6 (Tenzora)",
              lang: langParam,
            });
          } else {
            setFetchError("AniList ID is required for Server 6. Try another server.");
          }
        }

        // --- SERVER 7: TELEGRAM HLS (Dynamic via Aniko API) ---
        else if (activeServer === 7) {
          const langParam = playerLang.toLowerCase() === "dub" ? "dub" : "sub";
          const anilistId = resolvedAnilistId;
          const anikoBase = import.meta.env.VITE_ANIKO_SERVER_API;
          const edgeBase = import.meta.env.VITE_TELEGRAM_EDGE_URL || "https://tenzora-edge.hossainrafsan046.workers.dev";

          if (anilistId && anikoBase) {
            const res = await fetch(`${anikoBase}/api/telegram/${anilistId}/${langParam}/${activeEpisode}`, { signal });
            if (!res.ok) throw new Error("API failed for Server 7");
            const json = await res.json();
            if (cancelled) return;
            const key = Object.keys(json)[0];
            const data = json[key];

            if (data && data.streams && data.streams.length > 0) {
              // Priority: 'telegram' type → URL containing 'tenzora-edge' → first HLS stream
              const telegramStream =
                data.streams.find(s => s.type === "telegram") ||
                data.streams.find(s => s.url && s.url.includes("tenzora-edge")) ||
                data.streams.find(s => s.type === "hls" || (s.url && s.url.includes('.m3u8')));

              if (telegramStream) {
                // If the API returns a file_id instead of a full URL, construct the edge URL
                const streamUrl = telegramStream.url.startsWith("http")
                  ? telegramStream.url
                  : `${edgeBase}/stream/${telegramStream.url}`;

                const apiSkipTimes = {};
                if (data.intro && data.intro.end > 0) {
                  apiSkipTimes.op = [data.intro.start, data.intro.end];
                }
                if (data.outro && data.outro.end > 0) {
                  apiSkipTimes.ed = [data.outro.start, data.outro.end];
                }
                const hasSkipData = Object.keys(apiSkipTimes).length > 0;

                setStreamData({
                  server_name: "SERVER 7 (Telegram)",
                  lang: langParam,
                  sources: [{ url: streamUrl, type: 'hls' }],
                  subtitles: data.subtitles || [],
                  ...(hasSkipData ? { skipTimes: apiSkipTimes } : {}),
                });
                url = streamUrl;
              } else {
                setFetchError("No Telegram stream found for this episode. Try another server.");
              }
            } else {
              setFetchError("No streams found on Server 7 for this episode.");
            }
          } else {
            setFetchError("AniList ID or Server Config missing for Server 7.");
          }
        }
        }

        if (url) {
          if (activeServer === 2 || activeServer === 3) {
            // Inject Autoplay and premium params for Megaplay
            try {
              const urlObj = new URL(url);
              if (autoPlayRef.current) {
                urlObj.searchParams.set("autoplay", "1");
                urlObj.searchParams.set("muted", "1");
              } else {
                urlObj.searchParams.set("muted", "0");
              }

              // Cache buster & language override
              urlObj.searchParams.set("cb", Date.now().toString());
              urlObj.searchParams.set("lang", playerLang.toLowerCase());
              urlObj.searchParams.set("audio", playerLang.toLowerCase());

              const finalUrl = `${urlObj.toString()}#lang=${playerLang}`;
              setStreamUrl(finalUrl);
            } catch {
              const finalUrl = `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}#lang=${playerLang}`;
              setStreamUrl(finalUrl);
            }
          } else {
            // Keep Vidnest, Tryembed, Anineko, Telegram URLs clean without Megaplay-specific parameters
            setStreamUrl((activeServer === 1 || activeServer === 7) ? "aniko-stream" : url);
          }
        } else {
          setFetchError((prev) => prev || "Stream link not found for this server.");
        }
      } catch (err) {
        if (cancelled) return;
        console.error(`[Player] Server ${activeServer} Fetch Error:`, err);
        setFetchError(
          err.response?.data?.error ||
           err.message || "Failed to fetch stream. Try another server."
        );
      } finally {
        if (!cancelled) setStreamLoading(false);
      }
    };

    fetchStream();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    id,
    animeObjId,
    animeIdMal,
    animeIsMal,
    animeAnilistId,
    activeEpisode,
    playerLang,
    activeServer,
    setPageLoading,
    isMal,
    initialTime,
    isWatch2GetherMode,
    isResolvingServer,
    prefetchedStream,
  ]);

  return {
    streamUrl,
    streamData,
    streamLoading,
    fetchError,
    iframeLoaded,
    setIframeLoaded,
  };
}
