import { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import { Play, Pause, Bookmark, ChevronLeft, ChevronRight, Info, VolumeX, Volume2 } from "lucide-react";
import { addToWatchlist } from '../../services/watchlistService';
import { animeIdentity } from '../../utils/animeIdentity';
import { useAuth } from "../../hooks/useAuth";
import LoginModal from "../auth/LoginModal";
import { optimizeImage, tmdbImageAtSize, heroBackdropSrcSet, heroLogoSrcSet } from "../../utils/image";
import { getWatchUrl } from "../../utils/url";
import { fetchAnimeLogo, getTmdbAssets } from "../../services/api";
import { useLanguage } from "../../context/LanguageContext";
import { useRef } from "react";

const HeroTrailer = ({ trailerId, isMuted, onStateChange, onEnded, onError, activePlayerRef, ytReady }) => {
  const playerRef = useRef(null);
  const latest = useRef({ isMuted, onStateChange, onEnded, onError });
  useEffect(() => { latest.current = { isMuted, onStateChange, onEnded, onError }; }, [isMuted, onStateChange, onEnded, onError]);

  useEffect(() => {
    if (!ytReady || !window.YT || !window.YT.Player) return;

    const playerId = `youtube-player-${trailerId}`;
    
    playerRef.current = new window.YT.Player(playerId, {
      height: '100%',
      width: '100%',
      videoId: trailerId,
      playerVars: {
        autoplay: 1,
        mute: latest.current.isMuted ? 1 : 0,
        controls: 0,
        showinfo: 0,
        rel: 0,
        iv_load_policy: 3,
        modestbranding: 1,
        disablekb: 1,
        playsinline: 1,
        fs: 0,
        enablejsapi: 1,
        loop: 1,
        playlist: trailerId,
        origin: typeof window !== 'undefined' ? window.location.origin : ''
      },
      events: {
        onReady: (event) => {
          if (activePlayerRef) {
            activePlayerRef.current = event.target;
          }
          // The iframe must never receive clicks/keys: with controls=0 any
          // interaction only surfaces YouTube's centre play/pause overlay.
          const iframe = typeof event.target.getIframe === 'function' ? event.target.getIframe() : null;
          if (iframe) {
            iframe.style.pointerEvents = 'none';
            iframe.setAttribute('tabindex', '-1');
            iframe.setAttribute('aria-hidden', 'true');
          }
          if (latest.current.isMuted) event.target.mute?.();
          else { event.target.unMute?.(); event.target.setVolume?.(100); }
          // Autoplay (muted by default). State is reported back through
          // onStateChange, so the button label always matches the player.
          event.target.playVideo?.();
          const initial = typeof event.target.getPlayerState === 'function' ? event.target.getPlayerState() : -1;
          latest.current.onStateChange?.(initial === 1 ? 'playing' : initial === 3 ? 'buffering' : initial === 2 ? 'paused' : 'idle');
        },
        onStateChange: (event) => {
          // YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused,
          // 3 buffering, 5 cued. This is the single source of truth for
          // the Play/Pause label; nothing sets it optimistically.
          if (event.data === 1) latest.current.onStateChange?.('playing');
          else if (event.data === 2) latest.current.onStateChange?.('paused');
          else if (event.data === 3) latest.current.onStateChange?.('buffering');
          else if (event.data === 0) { latest.current.onStateChange?.('ended'); latest.current.onEnded?.(); }
          else latest.current.onStateChange?.('idle');
        },
        onError: () => {
          latest.current.onError?.();
        }
      }
    });

    const player = playerRef.current;
    return () => {
      if (activePlayerRef?.current === player) activePlayerRef.current = null;
      if (player && typeof player.destroy === 'function') player.destroy();
      if (playerRef.current === player) playerRef.current = null;
    };
  }, [trailerId, ytReady, activePlayerRef]);

  return (
    <div className="pointer-events-none absolute inset-0 [&_iframe]:pointer-events-none" aria-hidden="true">
      <div id={`youtube-player-${trailerId}`} className="absolute left-1/2 top-1/2 h-[300vh] w-[300vw] -translate-x-1/2 -translate-y-1/2 scale-[1.02] opacity-60 md:h-[150vh] md:w-[150vw]" />
    </div>
  );
};

export default function Hero({ data = [], isLoading }) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(true);
  // Playback state of the ACTIVE slide's trailer only, driven solely by
  // YT onStateChange. Reset on every slide change so a previous slide's
  // pause can never leak into the next slide or a return visit.
  const [trailerState, setTrailerState] = useState('idle');
  const [trailerStarted, setTrailerStarted] = useState(false);
  const heroRef = useRef(null);
  const heroVisibleRef = useRef(true);
  const resumeOnReturnRef = useRef(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [logos, setLogos] = useState({});
  const [failedLogos, setFailedLogos] = useState({});
  const requestedLogos = useRef(new Set());
  const [tmdbAssets, setTmdbAssets] = useState({});
  const requestedTmdbAssets = useRef(new Set());
  const [ytReady, setYtReady] = useState(() => Boolean(window.YT?.Player));
  const activePlayerRef = useRef(null);
  const [trailerReady, setTrailerReady] = useState(false);
  const trailerDelayRef = useRef(null);

  // Mute toggle sends raw postMessage commands to the YouTube iframe
  // (bypassing widgetapi.js) inside the click's user-activation window.
  // A render-time handler is used because the button only mounts once the
  // active slide has a trailer, so an effect-bound listener could miss it.
  const handleMuteToggle = () => {
    const newMuted = !isMuted;
    const player = activePlayerRef.current;
    const iframe = player && typeof player.getIframe === 'function' ? player.getIframe() : null;
    if (iframe?.contentWindow) {
      if (!newMuted) {
        iframe.contentWindow.postMessage('{"event":"command","func":"unMute","args":[]}', '*');
        iframe.contentWindow.postMessage('{"event":"command","func":"setVolume","args":[100]}', '*');
        iframe.contentWindow.postMessage('{"event":"command","func":"playVideo","args":[]}', '*');
      } else {
        iframe.contentWindow.postMessage('{"event":"command","func":"mute","args":[]}', '*');
      }
    }
    setIsMuted(newMuted);
  };

  useEffect(() => {
    if (window.YT && window.YT.Player) {
      return;
    }

    if (!document.getElementById('youtube-iframe-api')) {
      const tag = document.createElement('script');
      tag.id = 'youtube-iframe-api';
      tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName('script')[0];
      if (firstScriptTag) {
        firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
      } else {
        document.head.appendChild(tag);
      }
    }

    window.onYouTubeIframeAPIReady = () => {
      setYtReady(true);
    };
    const poll = setInterval(() => {
      if (window.YT?.Player) { setYtReady(true); clearInterval(poll); }
    }, 250);
    const stop = setTimeout(() => clearInterval(poll), 10000);
    return () => { clearInterval(poll); clearTimeout(stop); };
  }, []);
  const { user, triggerAuthToast, setGlobalWatchlist } = useAuth();
  const { language } = useLanguage();
  const lang = language === "JP" ? "ja" : "en";

  const displayData = useMemo(() => data?.slice(0, 10) || [], [data]);

  // Preload the first hero backdrop (responsive) so the LCP image starts
  // downloading before the slide renders. Removed on unmount / data change.
  useEffect(() => {
    const first = displayData[0];
    const firstBackdrop = (first && tmdbAssets[first.id]?.backdrop) || first?.bannerImage || first?.coverImage?.extraLarge;
    if (!firstBackdrop) return undefined;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = tmdbImageAtSize(firstBackdrop, 'w1280');
    const srcSet = heroBackdropSrcSet(firstBackdrop);
    if (srcSet) {
      link.setAttribute('imagesrcset', srcSet);
      link.setAttribute('imagesizes', '100vw');
    }
    link.setAttribute('fetchpriority', 'high');
    document.head.appendChild(link);
    return () => { link.remove(); };
  }, [displayData, tmdbAssets]);
  const timerRef = useRef(null);

  const advanceSlide = useCallback(() => {
    setCurrentIndex((prev) => (prev + 1) % displayData.length);
  }, [displayData.length]);

  // 4-second delay before trailer playback begins on the active slide.
  // Any previous slide's playback state is discarded here.
  useEffect(() => {
    setTrailerState('idle');
    setTrailerStarted(false);
    resumeOnReturnRef.current = false;
    setTrailerReady(false);
    if (trailerDelayRef.current) clearTimeout(trailerDelayRef.current);
    trailerDelayRef.current = setTimeout(() => setTrailerReady(true), 4000);
    return () => {
      if (trailerDelayRef.current) clearTimeout(trailerDelayRef.current);
    };
  }, [currentIndex]);

  const startFallbackTimerRef = useRef(null);
  const startFallbackTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      // Never advance slides while the hero is off-screen / tab hidden;
      // re-check later instead of cycling unseen slides.
      if (document.hidden || !heroVisibleRef.current) { startFallbackTimerRef.current?.(); return; }
      advanceSlide();
    }, 8000);
  }, [advanceSlide]);
  useEffect(() => { startFallbackTimerRef.current = startFallbackTimer; }, [startFallbackTimer]);

  useEffect(() => {
    if (displayData.length === 0) return;
    
    // Initial start
    startFallbackTimer();
    
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [currentIndex, displayData.length, startFallbackTimer]);

  const handleTrailerState = useCallback((state) => {
    setTrailerState(state);
    if (state === 'playing') {
      setTrailerStarted(true);
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    }
  }, []);

  const handleToggleTrailer = () => {
    const player = activePlayerRef.current;
    if (!player) {
      // Trailer delay has not elapsed / player not built yet: start it now
      // instead of a dead click. Label updates via onStateChange.
      setTrailerReady(true);
      return;
    }
    const actual = typeof player.getPlayerState === 'function' ? player.getPlayerState() : null;
    const isPlaying = actual !== null ? (actual === 1 || actual === 3) : trailerState === 'playing';
    // No optimistic state flip: YT onStateChange reports the real result,
    // so the icon can never disagree with the player.
    if (isPlaying) player.pauseVideo?.();
    else player.playVideo?.();
  };

  // Pause when the hero scrolls out of view or the tab is hidden, and
  // resume on return. A muted manual pause also expires off-screen (the
  // trailer autoplays muted again on return, e.g. after a Details visit);
  // an unmuted manual pause is respected so sound never restarts itself.
  const isMutedRef = useRef(isMuted);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  useEffect(() => {
    const pauseForHide = () => {
      const player = activePlayerRef.current;
      if (!player) return;
      const actual = typeof player.getPlayerState === 'function' ? player.getPlayerState() : null;
      if (actual === 1 || actual === 3) {
        resumeOnReturnRef.current = true;
        player.pauseVideo?.();
      } else if (actual === 2 && isMutedRef.current) {
        resumeOnReturnRef.current = true;
      }
    };
    const resumeOnShow = () => {
      if (!resumeOnReturnRef.current) return;
      resumeOnReturnRef.current = false;
      activePlayerRef.current?.playVideo?.();
    };
    let observer = null;
    if (heroRef.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(([entry]) => {
        heroVisibleRef.current = entry.isIntersecting;
        if (entry.isIntersecting) resumeOnShow();
        else pauseForHide();
      }, { threshold: 0.2 });
      observer.observe(heroRef.current);
    }
    const onVisibility = () => {
      if (document.hidden) pauseForHide();
      else if (heroVisibleRef.current) resumeOnShow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // Re-run when data arrives: before that only the loading skeleton
    // (without heroRef) is rendered, so there is nothing to observe.
  }, [displayData.length]);

  useEffect(() => {
    // Fetch logos for all hero items
    displayData.forEach(async (anime) => {
      // Create a unique key for the state to force update if language changes
      const logoKey = `${anime.id}_${lang}`;
      if (!requestedLogos.current.has(logoKey)) {
        requestedLogos.current.add(logoKey);
        const title = lang === "ja" ? (anime.title?.romaji || anime.title?.native) : (anime.title?.english || anime.title?.romaji);
        const logo = await fetchAnimeLogo(anime.id, title, lang, {
          english: anime.title?.english,
          romaji: anime.title?.romaji,
          native: anime.title?.native,
          year: anime.seasonYear || anime.startDate?.year,
          format: anime.format,
          countryOfOrigin: anime.countryOfOrigin,
        });
        if (logo) {
          setLogos(prev => ({ ...prev, [logoKey]: logo }));
        }
      }
    });
  }, [displayData, lang]);

  useEffect(() => {
    let isMounted = true;

    displayData.forEach(async (anime) => {
      const assetKey = `${anime.id}_${lang}`;
      if (requestedTmdbAssets.current.has(assetKey)) return;
      requestedTmdbAssets.current.add(assetKey);

      const assets = await getTmdbAssets({
        english: anime.title?.english,
        romaji: anime.title?.romaji,
        native: anime.title?.native,
        year: anime.seasonYear || anime.startDate?.year,
        format: anime.format,
        countryOfOrigin: anime.countryOfOrigin,
      });
      if (isMounted && assets && !assets.failed) {
        setTmdbAssets(prev => ({ ...prev, [anime.id]: assets }));
      }
    });

    return () => {
      isMounted = false;
    };
  }, [displayData, lang]);


  if (isLoading || displayData.length === 0) {
    return (
      <div className="relative h-[520px] w-full animate-pulse overflow-hidden border-b border-white/[0.08] bg-[#050609] md:h-[680px]">
        <div className="absolute inset-0 bg-white/[0.025]" />
      </div>
    );
  }

  const handleWatchLater = async (anime) => {
    if (!user) {
      triggerAuthToast("Sign in to manage your watchlist");
      setShowLoginModal(true);
      return;
    }
    const result = await addToWatchlist(anime.id, anime.title?.english || anime.title?.romaji, anime.coverImage?.large, 'Planning', 0, 0, animeIdentity(anime));
    if (result.success) setGlobalWatchlist(result.watchlist);
    triggerAuthToast(result.success ? 'Added to watchlist' : result.message, result.success ? 'success' : 'error');
  };

  return (
    <div ref={heroRef} className="group relative h-[550px] w-full select-none overflow-hidden border-b border-white/[0.1] bg-[#050609] font-sans md:h-[680px]">
      {displayData.map((anime, i) => {
        const isFirst = i === 0;
        const isActive = i === currentIndex;
        
        const title = lang === "ja" ? (anime.title?.romaji || anime.title?.native) : (anime.title?.english || anime.title?.romaji);
        const watchUrl = getWatchUrl(anime.id, anime.title);
        const logoKey = `${anime.id}_${lang}`;
        const tmdbAsset = tmdbAssets[anime.id];
        const tmdbImageUrl = tmdbAsset?.backdrop;
        const backdrop = tmdbImageUrl || anime.bannerImage || anime.coverImage?.extraLarge;
        const trailerId = tmdbAsset?.trailer || (anime.trailer?.site === "youtube" ? anime.trailer.id : null);

        return (
          <div
            key={anime.id}
            className={`absolute inset-0 transition-opacity duration-[1200ms] ease-in-out ${isActive ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"}`}
          >
            {/* Cinematic Blurred Background or Trailer */}
            <div className="absolute inset-0 overflow-hidden bg-[#050609]">
              <img
                key={backdrop}
                src={optimizeImage(tmdbImageAtSize(backdrop, 'w1280'))}
                srcSet={heroBackdropSrcSet(backdrop)}
                sizes="100vw"
                alt={title}
                width={1920}
                height={1080}
                fetchPriority={isActive ? "high" : "auto"}
                loading={isFirst ? "eager" : "lazy"}
                decoding="async"
                onError={(e) => {
                  const target = e.currentTarget;
                  // Fallback chain: TMDB backdrop -> AniList banner -> cover.
                  // srcSet must be cleared or the browser keeps retrying it.
                  const fallbacks = [anime.bannerImage, anime.coverImage?.extraLarge, anime.coverImage?.large]
                    .filter((u) => u && u !== backdrop);
                  // Step counter prevents ping-ponging between two failing URLs.
                  const step = Number(target.dataset.fallbackStep || 0);
                  const next = fallbacks[step];
                  target.dataset.fallbackStep = String(step + 1);
                  if (next) {
                    target.removeAttribute('srcset');
                    target.src = next;
                  }
                }}
                className={`pointer-events-none absolute inset-0 z-[1] h-full w-full object-cover object-[center_20%] transition-opacity duration-1000 md:object-center ${isActive && trailerId && trailerStarted && trailerState !== 'paused' && trailerState !== 'error' ? 'opacity-0' : 'opacity-100'}`}
              />
              {isActive && trailerReady && trailerId && trailerState !== 'error' && (
                <HeroTrailer
                  key={`${anime.id}-${trailerId}`}
                  trailerId={trailerId}
                  isMuted={isMuted}
                  activePlayerRef={activePlayerRef}
                  ytReady={ytReady}
                  onStateChange={handleTrailerState}
                  onEnded={advanceSlide}
                  onError={() => { setTrailerState('error'); startFallbackTimer(); }}
                />
              )}
              {/* Layered cinematic fades preserve contrast over poster art and video. */}
              <div className="pointer-events-none absolute inset-0 z-[2] bg-[radial-gradient(circle_at_70%_35%,transparent_0%,rgba(5,5,9,0.03)_42%,rgba(5,5,9,0.22)_100%)]" />
              <div className="pointer-events-none absolute bottom-0 left-0 z-[2] h-[45%] w-full bg-gradient-to-t from-[#050609] via-[#050609]/45 to-transparent" />
              <div className="pointer-events-none absolute left-0 top-0 z-[2] h-full w-[65%] bg-gradient-to-r from-[#050609]/70 via-[#050609]/20 to-transparent md:w-[45%]" />
            </div>

            {/* Content Container */}
            <div className="container pointer-events-none relative z-20 mx-auto flex h-full max-w-[1720px] flex-col justify-end pb-20 pl-16 pr-6 md:justify-end md:pb-28 md:pl-28 md:pr-12">
              <div className={`pointer-events-auto flex w-full min-w-0 max-w-[min(540px,100%)] flex-col items-start text-left transition-all duration-700 delay-100 ${isActive ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0"}`}>

                {/* Anime Title or Logo */}
                {logos[logoKey] && !failedLogos[logoKey] ? (
                  <img
                    src={tmdbImageAtSize(logos[logoKey], 'original')}
                    srcSet={heroLogoSrcSet(logos[logoKey])}
                    sizes="280px"
                    alt={title}
                    width={280}
                    height={80}
                    onError={() => {
                      setFailedLogos(prev => (prev[logoKey] ? prev : { ...prev, [logoKey]: true }));
                    }}
                    className="mb-4 h-auto max-h-20 w-auto max-w-[min(280px,100%)] object-contain object-left drop-shadow-[0_8px_24px_rgba(0,0,0,0.9)]"
                    loading={isFirst ? "eager" : "lazy"}
                    decoding="async"
                  />
                ) : (
                  <h2 className="mb-4 line-clamp-2 max-w-full break-words text-3xl font-semibold leading-tight tracking-[-0.04em] text-white drop-shadow-[0_8px_24px_rgba(0,0,0,0.95)] md:text-4xl">
                    {title}
                  </h2>
                )}

                {/* Compact metadata */}
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-3 py-1 font-sans text-xs font-medium uppercase tracking-[0.08em] text-white/75 backdrop-blur-sm">
                  <span>{anime.format || "ONA"}</span>
                  <span className="text-white/40">•</span>
                  <span>{anime.seasonYear || "TBA"}</span>
                  <span className="text-white/40">•</span>
                  <span>HD</span>
                </div>

                {/* Synopsis */}
                <p className="mb-6 max-w-[min(36rem,100%)] line-clamp-2 font-sans text-sm leading-relaxed tracking-normal text-white/70">
                  {anime.description?.replace(/<[^>]*>?/gm, '') || "No description available."}
                </p>

                {/* Call to Action Buttons */}
                <div className="relative z-30 flex w-full flex-wrap items-center gap-3 md:w-auto">
                  <Link 
                    to={watchUrl} 
                    className="flex items-center justify-center gap-2 rounded-full border border-white bg-white px-4 py-2.5 whitespace-nowrap sm:px-6 text-sm font-medium text-black transition-colors hover:bg-white/90"
                  >
                    <Play size={18} fill="currentColor" />
                    Watch Now
                  </Link>

                  <Link 
                    to={`/anime/${anime.id}`}
                    className="flex items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2.5 whitespace-nowrap sm:px-6 text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/20"
                  >
                    <Info size={18} />
                    Details
                  </Link>
                  <button aria-label="Watch later" onClick={() => handleWatchLater(anime)} className="rounded-full border border-white/20 bg-white/10 p-3 text-white backdrop-blur-md transition-colors hover:bg-white/20"><Bookmark size={18} /></button>
                </div>
              </div>

              {/* Trailer controls stay outside the iframe so sound and playback remain user-controllable. */}
              {isActive && trailerId && trailerState !== 'error' && (
              <div className="pointer-events-auto absolute bottom-20 right-6 z-30 flex items-center gap-2 md:bottom-32 md:right-12">
                <button
                  onClick={handleToggleTrailer}
                  aria-label={trailerState === 'playing' || trailerState === 'buffering' ? "Pause trailer" : "Play trailer"}
                  className="flex h-10 w-10 items-center justify-center border border-white/30 bg-black/45 text-white backdrop-blur-md transition-all hover:border-discord-300 hover:bg-discord-600/80"
                >
                  {trailerState === 'playing' || trailerState === 'buffering' ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
                </button>
                <button
                  onClick={handleMuteToggle}
                  aria-label={isMuted ? "Turn trailer sound on" : "Mute trailer"}
                  className="flex h-10 w-10 items-center justify-center border border-white/30 bg-black/45 text-white backdrop-blur-md transition-all hover:border-discord-300 hover:bg-discord-600/80"
                >
                  {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
              </div>
              )}
            </div>
          </div>
        );
      })}

      {/* Horizontal Slider Pagination Dots */}
      <div className="absolute bottom-6 left-0 right-0 z-50 flex items-center justify-center gap-2">
        {displayData.map((_, i) => (
          <button
            key={i}
            onClick={() => setCurrentIndex(i)}
            className={`transition-all duration-300 ${
              currentIndex === i ? "w-6 h-1.5 bg-primary" : "w-1.5 h-1.5 bg-white/40 hover:bg-white/60"
            }`}
            aria-label={`Go to slide ${i + 1}`}
          />
        ))}
      </div>

      {/* Navigation Arrows */}
      <button 
        onClick={() => setCurrentIndex((prev) => (prev === 0 ? displayData.length - 1 : prev - 1))}
        className="absolute left-3 top-1/2 z-40 flex h-10 w-10 -translate-y-1/2 items-center justify-center border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-discord-300 hover:bg-discord-600/80 md:left-6 md:h-12 md:w-12"
        aria-label="Previous Slide"
      >
        <ChevronLeft size={24} />
      </button>

      <button 
        onClick={() => setCurrentIndex((prev) => (prev === displayData.length - 1 ? 0 : prev + 1))}
        className="absolute right-3 top-1/2 z-40 flex h-10 w-10 -translate-y-1/2 items-center justify-center border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-discord-300 hover:bg-discord-600/80 md:right-6 md:h-12 md:w-12"
        aria-label="Next Slide"
      >
        <ChevronRight size={24} />
      </button>

      <LoginModal isOpen={showLoginModal} onClose={() => setShowLoginModal(false)} />
    </div>
  );
}
