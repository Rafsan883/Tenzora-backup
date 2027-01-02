import React, { useState, useEffect, useRef, memo } from "react";
import { Link } from "react-router-dom";
import { useLanguage } from "../../context/LanguageContext";
import { optimizeImage, tmdbImageAtSize, cardPosterSrcSet } from "../../utils/image";
import { getWatchUrl } from "../../utils/url";
import { Mic, Plus } from "lucide-react";
import { getTmdbPoster } from "../../services/api";
import SaveAsPopOver from "./SaveAsPopOver";

const formatProgressTime = (timeInSeconds) => {
  const totalSeconds = Math.floor(timeInSeconds);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

const AnimeCard = memo(({ anime, showProgressOverlay = false }) => {
  const [isVisible, setIsVisible] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [showSaveMenu, setShowSaveMenu] = useState(false);
  const [tmdbPoster, setTmdbPoster] = useState(null);
  const cardRef = useRef(null);
  const tmdbRequested = useRef(false);
  const hoverTimeoutRef = useRef(null);
  const { getTitle } = useLanguage();

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "200px" } // Load slightly before entering viewport
    );

    const card = cardRef.current;
    if (card) observer.observe(card);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Lazy-fetch TMDB high-res poster when card scrolls into view
  useEffect(() => {
    if (!isVisible || tmdbRequested.current || !anime?.title) return;
    tmdbRequested.current = true;
    getTmdbPoster(anime.title, {
      year: anime.seasonYear || anime.startDate?.year,
      format: anime.format,
      countryOfOrigin: anime.countryOfOrigin,
    }).then(url => { if (url) setTmdbPoster(url); });
  }, [isVisible, anime?.id]);

  useEffect(() => () => clearTimeout(hoverTimeoutRef.current), []);

  if (!anime) return null;

  const title = getTitle(anime.title);
  const format = (anime.format || "TV").toString().toUpperCase();

  const episodeFields = anime.episodes && typeof anime.episodes === "object" ? anime.episodes : {};
  const totalEpisodes = anime.episodeCount
    ?? episodeFields.total
    ?? (typeof anime.episodes === "number" || typeof anime.episodes === "string" ? anime.episodes : null)
    ?? anime.nextAiringEpisode?.episode
    ?? null;
  // Only explicit sub/dub counts get CC/mic badges. Falling back to the
  // total fabricated all three badges from one number (movie cards read
  // "CC 1 [mic] 1 1"). Movies show no episode badges at all — the format
  // tag already says MOVIE — and a lone total of 1 is not shown either.
  const posCount = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
  const subtitleEpisodes = posCount(anime.subCount ?? anime.subEpisodes ?? episodeFields.sub ?? episodeFields.subbed);
  const dubEpisodes = posCount(anime.dubCount ?? anime.dubEpisodes ?? episodeFields.dub ?? episodeFields.dubbed);
  const totalCount = posCount(totalEpisodes);
  const isMovie = format === "MOVIE";
  const showTotal = !isMovie && totalCount > 1;
  const hasBottomBadges = !isMovie && Boolean(subtitleEpisodes || dubEpisodes || showTotal);
  const episodeNumber = Number(anime.episode);
  const hasEpisode = Number.isFinite(episodeNumber) && episodeNumber > 0;
  const rawCurrentTime = Number(anime.currentTime);
  const hasSavedTime = Number.isFinite(rawCurrentTime) && rawCurrentTime > 0;
  const rawDuration = Number(anime.duration);
  const hasValidDuration = Number.isFinite(rawDuration) && rawDuration > 0;
  const progressPercent = hasValidDuration
    ? Math.max(0, Math.min(100, ((hasSavedTime ? rawCurrentTime : 0) / rawDuration) * 100))
    : 0;
  const totalEpisodesNum = Number(totalEpisodes);
  // Hide an impossible total (e.g. "Episode 2 / 1" for a still-airing show).
  const hasTotalEpisodes = Number.isFinite(totalEpisodesNum) && totalEpisodesNum > 0 && (!hasEpisode || totalEpisodesNum >= episodeNumber);
  
  // Format watch URL
  const queryParams = new URLSearchParams();
  if (anime.isMAL) queryParams.set("mal", "true");
  if (anime.isProgress) {
    queryParams.set("ep", anime.episode || 1);
    if (anime.currentTime) queryParams.set("t", anime.currentTime);
  }
  const queryString = queryParams.toString();
  const cardUrl = `${getWatchUrl(anime.id, anime.title)}${queryString ? `?${queryString}` : ""}`;

  // Hover Events for GlobalHoverManager
  const handlePointerEnter = (e) => {
    // Completely disable hover card on touch/mobile devices
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (window.innerWidth < 768) return; // Strict guard for mobile screens
    if (window.matchMedia('(hover: none)').matches) return; // Fallback CSS check

    clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = setTimeout(() => {
      if (!cardRef.current) return;
      // Fresh rect at show time: the card may have moved during the delay.
      const rect = cardRef.current.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return;
      // Send the card's own normalized fields so the preview matches the
      // badges on this card exactly (episodes total, averageScore first).
      const cardScore = anime.averageScore ?? anime.meanScore
        ?? (Number.isFinite(Number(anime.score)) && anime.score != null
          ? Math.round(Number(anime.score) <= 10 ? Number(anime.score) * 10 : Number(anime.score))
          : null);
      window.dispatchEvent(new CustomEvent('show-anime-hover', {
        detail: {
          anime: {
            ...anime,
            episodes: totalEpisodes ?? anime.episodes,
            averageScore: cardScore,
            status: anime.status ?? (anime.nextAiringEpisode ? 'RELEASING' : undefined),
          },
          rect,
        }
      }));
    }, 400); // 400ms delay to prevent accidental hovers
  };

  const handlePointerLeave = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    clearTimeout(hoverTimeoutRef.current);
    window.dispatchEvent(new CustomEvent('hide-anime-hover'));
  };

  return (
    <div 
      ref={cardRef} 
      className="group relative flex w-full flex-col font-sans"
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      {/* Poster Container */}
      <Link 
        to={cardUrl}
        className="group/poster relative block aspect-[2/3] w-full cursor-pointer overflow-hidden border border-white/[0.11] bg-[#07080c] shadow-[0_14px_32px_rgba(0,0,0,0.38)] transition-[transform,border-color,box-shadow] duration-300 hover:-translate-y-1 hover:border-discord-400/70 hover:shadow-[0_16px_34px_rgba(88,101,242,0.2)]"
      >
        {isVisible && !imgError ? (
          <img
            src={tmdbPoster ? tmdbImageAtSize(tmdbPoster, 'w500') : optimizeImage(anime.coverImage?.extraLarge || anime.coverImage?.large || anime.coverImage?.medium)}
            srcSet={tmdbPoster ? cardPosterSrcSet(tmdbPoster) : undefined}
            sizes="(max-width: 640px) 33vw, (max-width: 1024px) 20vw, 220px"
            alt={title}
            width={440}
            height={660}
            loading="lazy"
            decoding="async"
            onError={(e) => {
              // Fallback chain: TMDB poster -> AniList extraLarge -> large -> medium -> placeholder.
              if (tmdbPoster) { setTmdbPoster(null); return; }
              const target = e.currentTarget;
              const fallbacks = [anime.coverImage?.large, anime.coverImage?.medium].filter(Boolean);
              const step = Number(target.dataset.fallbackStep || 0);
              const next = fallbacks[step];
              target.dataset.fallbackStep = String(step + 1);
              if (next) {
                target.removeAttribute('srcset');
                target.src = next;
              } else {
                setImgError(true);
              }
            }}
            className="h-full w-full object-cover brightness-[0.92] saturate-[0.88] transition-[transform,filter] duration-500 ease-out group-hover/poster:scale-[1.06] group-hover/poster:brightness-105 group-hover/poster:saturate-100"
          />
        ) : (
          <div className="h-full w-full animate-shimmer bg-[#0b0c11]" />
        )}
        
        <div className="pointer-events-none absolute inset-0 z-[5] bg-gradient-to-t from-black/95 via-black/15 to-transparent opacity-85 transition-opacity duration-300 group-hover/poster:opacity-100" />
        <div className="pointer-events-none absolute inset-0 z-[6] border border-transparent transition-colors duration-300 group-hover/poster:border-discord-400/35" />

        {/* Format Tag (Top Left) */}
        <div className="absolute left-2 top-2 z-10 rounded-[2px] border border-white/20 bg-black/80 px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-[0.12em] text-white shadow-sm backdrop-blur-md">
          {format}
        </div>

        {hasBottomBadges && (
          <div className="absolute bottom-2 left-2 right-2 z-10 flex items-center gap-1 font-sans text-[10px] font-bold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            {!isMovie && subtitleEpisodes && (
              <span className="inline-flex items-center gap-1 rounded-[3px] bg-black/70 px-1.5 py-0.5 text-white/90">
                <span className="text-[9px] uppercase leading-none">cc</span>
                {subtitleEpisodes}
              </span>
            )}
            {!isMovie && dubEpisodes && (
              <span className="inline-flex items-center gap-1 rounded-[3px] bg-black/70 px-1.5 py-0.5 text-white/90">
                <Mic size={10} strokeWidth={2.5} aria-hidden="true" />
                {dubEpisodes}
              </span>
            )}
            {showTotal && (
              <span className="inline-flex items-center rounded-[3px] bg-black/70 px-1.5 py-0.5 text-white/90">
                {totalCount}
              </span>
            )}
          </div>
        )}

        {showProgressOverlay && hasEpisode && (
          <div className={`pointer-events-none absolute right-2 z-10 rounded-[4px] border border-white/10 bg-black/80 px-2 py-0.5 font-sans text-[11px] font-bold leading-tight tracking-[0.02em] text-white shadow-[0_4px_12px_rgba(0,0,0,0.65)] backdrop-blur-sm ${hasBottomBadges ? "bottom-[34px]" : "bottom-2"}`}>
            {hasSavedTime ? `EP ${episodeNumber} • ${formatProgressTime(rawCurrentTime)}` : `EP ${episodeNumber}`}
          </div>
        )}

        {showProgressOverlay && hasValidDuration && (
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-20 h-[3px] bg-white/20">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        )}
      </Link>

      {/* Quick Add Button (Top Right) - Extracted from Link to prevent navigation */}
      <div className="pointer-events-none absolute right-2 top-2 z-20 opacity-0 transition-opacity duration-200 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-md:pointer-events-auto max-md:opacity-100">
        <button 
          aria-label="Save to list"
          title="Save to list"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowSaveMenu(!showSaveMenu);
          }}
          className="flex h-7 w-7 items-center justify-center border border-white/20 bg-black/80 text-white shadow-[0_4px_14px_rgba(0,0,0,0.35)] backdrop-blur-md transition-all hover:border-discord-300 hover:bg-discord-600 hover:text-white"
        >
          <Plus size={14} strokeWidth={3} />
        </button>
        
        {/* Save As Menu Popover */}
        {showSaveMenu && (
          <SaveAsPopOver 
            animeId={anime.id}
            anime={anime}
            onClose={() => setShowSaveMenu(false)} 
          />
        )}
      </div>

      {/* Title Below Poster (Senpaiflix Style) */}
      <div className="mt-3 px-1 text-center">
        <Link to={cardUrl}>
          <h3 title={title} className="line-clamp-2 text-center font-sans text-[11px] font-bold leading-[1.45] tracking-[0.015em] text-white/90 transition-colors group-hover:text-indigo-200 md:text-xs">
            {title}
          </h3>
          {showProgressOverlay && hasEpisode && (
            <p className="mt-1 text-center font-sans text-[11px] font-medium leading-tight text-white/60">
              {hasTotalEpisodes ? `Episode ${episodeNumber} / ${totalEpisodesNum}` : `Episode ${episodeNumber}`}
            </p>
          )}
        </Link>
      </div>
    </div>
  );
});

AnimeCard.displayName = "AnimeCard";
export default AnimeCard;
