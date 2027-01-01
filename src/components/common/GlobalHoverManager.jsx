import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useLanguage } from "../../context/LanguageContext";
import { getWatchUrl } from "../../utils/url";
import { Play, X } from "lucide-react";
import DOMPurify from 'dompurify';

export default function GlobalHoverManager() {
  const location = useLocation();
  return <HoverCard key={location.key} />;
}

// Navbar is fixed at top-4 with z-[110] and is ~76px tall on desktop;
// the preview must stay below it and underneath it in stacking order.
const NAV_CLEARANCE = 88;
const CARD_WIDTH = 320;
const CARD_EST_HEIGHT = 440;

function HoverCard() {
  const [hoverData, setHoverData] = useState({ anime: null, rect: null });
  const [isHovered, setIsHovered] = useState(false);
  const hoverRef = useRef(null);
  const close = useCallback(() => {
    setIsHovered(false);
    setHoverData({ anime: null, rect: null });
  }, []);
  const { getTitle } = useLanguage();
  const navigate = useNavigate();

  useEffect(() => {
    let hideTimeout;

    const handleShow = (e) => {
      clearTimeout(hideTimeout);
      setHoverData(e.detail);
      setIsHovered(true);
    };

    const handleHide = () => {
      hideTimeout = setTimeout(() => {
        setIsHovered(false);
        setTimeout(() => setHoverData({ anime: null, rect: null }), 200); // Wait for transition
      }, 100);
    };

    window.addEventListener('show-anime-hover', handleShow);
    window.addEventListener('hide-anime-hover', handleHide);

    return () => {
      window.removeEventListener('show-anime-hover', handleShow);
      window.removeEventListener('hide-anime-hover', handleHide);
      clearTimeout(hideTimeout);
    };
  }, []);

  const isOpen = Boolean(hoverData.anime && hoverData.rect);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const onScroll = (e) => {
      // Scrolling inside the preview itself (short viewports) is fine;
      // any page/container scroll closes it so it never detaches from
      // its card or slides under the navbar.
      if (hoverRef.current && e.target instanceof Node && hoverRef.current.contains(e.target)) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen, close]);

  if (!isOpen) return null;

  const { anime, rect } = hoverData;
  const title = getTitle(anime.title);
  
  // Position beside the card, clamped inside the viewport and always
  // below the fixed navbar; z-index stays under the navbar's z-[110].
  const isRightSide = rect.right + CARD_WIDTH + 10 > window.innerWidth;
  const desiredTop = rect.top + CARD_EST_HEIGHT > window.innerHeight
    ? rect.bottom - CARD_EST_HEIGHT
    : rect.top;
  const maxTop = Math.max(NAV_CLEARANCE, window.innerHeight - CARD_EST_HEIGHT - 10);
  const style = {
    position: 'fixed',
    top: Math.min(Math.max(desiredTop, NAV_CLEARANCE), maxTop),
    left: Math.min(
      Math.max(isRightSide ? rect.left - CARD_WIDTH - 10 : rect.right + 10, 10),
      Math.max(10, window.innerWidth - CARD_WIDTH - 10),
    ),
    zIndex: 90,
    maxHeight: `calc(100vh - ${NAV_CLEARANCE + 10}px)`,
    overflowY: 'auto',
  };

  // Fields come from the card's own data (AnimeCard normalizes episodes /
  // score / status into the event). Fallbacks only fill genuine gaps and
  // use the same precedence, so the preview cannot disagree with the card
  // (e.g. meanScore 89 here vs averageScore 90 on the card).
  const rawScore = anime.averageScore ?? anime.meanScore ?? anime.score ?? anime.rating ?? null;
  const score = rawScore == null || !Number.isFinite(Number(rawScore))
    ? null
    : Math.round(Number(rawScore) <= 10 ? Number(rawScore) * 10 : Number(rawScore));
  const episodeFields = anime.episodes && typeof anime.episodes === 'object' ? anime.episodes : {};
  const episodes = anime.episodeCount
    ?? episodeFields.total
    ?? (typeof anime.episodes === 'number' || typeof anime.episodes === 'string' ? anime.episodes : null)
    ?? anime.nextAiringEpisode?.episode
    ?? anime.subCount
    ?? null;
  const rawStatus = anime.status || anime.airingStatus
    || (anime.nextAiringEpisode ? 'RELEASING' : null);
  const status = rawStatus
    ? String(rawStatus).toUpperCase().replace(/\s+/g, '_')
        .replace('CURRENTLY_AIRING', 'RELEASING')
        .replace('FINISHED_AIRING', 'FINISHED')
        .replace('NOT_YET_AIRED', 'NOT_YET_RELEASED')
    : null;
  const statusColor = status === "RELEASING" ? "text-accent" : "text-white";

  return (
    <div 
      ref={hoverRef}
      style={style}
      onMouseEnter={() => {
        setIsHovered(true);
        window.dispatchEvent(new CustomEvent('show-anime-hover', { detail: hoverData }));
      }}
      onMouseLeave={() => window.dispatchEvent(new CustomEvent('hide-anime-hover'))}
      className={`w-[320px] bg-bg/95 backdrop-blur-xl border border-border shadow-2xl rounded-xl p-5 font-senpai transition-all duration-200 pointer-events-auto ${isHovered ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'}`}
    >
      <div className="flex justify-between items-start mb-2">
        <h2 className="text-white text-lg font-bold leading-tight pr-6">{title}</h2>
        <div className="flex items-center gap-2 shrink-0">
          {score != null && (
            <div className="flex items-center gap-1 bg-surfaceHover px-1.5 py-0.5 rounded text-primary font-bold text-xs">
              ★ {score}
            </div>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); close(); }}
            className="w-6 h-6 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/15 text-white/40 hover:text-white transition-all duration-200 cursor-pointer"
            title="Close"
          >
            <X size={12} />
          </button>
        </div>
      </div>
      
      {anime.title?.native && (
        <div className="text-textMuted text-xs mb-3 italic">{anime.title.native}</div>
      )}

      {/* Tags Line 1 */}
      <div className="flex items-center gap-2 mb-3 text-xs font-semibold">
        <span className="bg-primary text-black px-1.5 py-0.5 rounded uppercase tracking-wider">HD</span>
        <span className="bg-white/10 text-white px-1.5 py-0.5 rounded uppercase tracking-wider">{anime.format || "TV"}</span>
        {(anime.format || "").toUpperCase() !== "MOVIE" && <span className="text-textMuted">EP {episodes ?? "TBA"}</span>}
      </div>

      {/* Quoted Synopsis */}
      {anime.description && (
        <div className="text-textMuted text-[11px] leading-relaxed line-clamp-4 pl-3 border-l-2 border-border mb-4 italic" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(anime.description || '') }} />
      )}

      {/* Metadata Grid */}
      <div className="grid grid-cols-2 gap-y-1 text-xs mb-4">
        {status && <div className="text-textMuted">Status: <span className={`font-bold ${statusColor}`}>{status}</span></div>}
        <div className="text-textMuted">Aired: <span className="text-white">{anime.seasonYear || anime.startDate?.year || "TBA"}</span></div>
      </div>

      {/* Genres Pills */}
      {anime.genres && anime.genres.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-5">
          {anime.genres.slice(0, 4).map(g => (
            <span key={g} className="text-[10px] text-textMuted border border-white/10 px-2 py-0.5 rounded-full whitespace-nowrap">
              {g}
            </span>
          ))}
          {anime.genres.length > 4 && <span className="text-[10px] text-textMuted border border-white/10 px-2 py-0.5 rounded-full">+{anime.genres.length - 4}</span>}
        </div>
      )}

      {/* Watch Now Button */}
      <button 
        onClick={() => {
          close();
          navigate(getWatchUrl(anime.id, anime.title));
        }}
        className="w-full bg-white text-black font-bold py-2.5 rounded hover:bg-gray-200 transition-colors flex items-center justify-center gap-2"
      >
        <Play size={16} fill="currentColor" />
        WATCH NOW
      </button>
    </div>
  );
}
