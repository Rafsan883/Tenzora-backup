import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getWatchUrl } from "../../utils/url";

// Watch Order / Seasons strip: full franchise chain A-to-Z.
// Card design is the original Seasons card (200x110 banner, title overlay,
// EPS pill); current entry is red with a CURRENT pill, upcoming is marked.
export default function SeasonsSection({ stableSeasons, getTitle }) {
 const { t } = useTranslation();
 const scrollRef = useRef(null);
 const activeRef = useRef(null);
 const scroll = (dir) => scrollRef.current?.scrollBy({ left: dir * 250, behavior: 'smooth' });

 const chainKey = (stableSeasons || []).map((s) => s.id).join(",");
 useEffect(() => {
   // Keep the current season visible in long chains without scrolling the page.
   const el = activeRef.current;
   const box = scrollRef.current;
   if (el && box) box.scrollLeft = Math.max(0, el.offsetLeft - box.clientWidth / 2 + 100);
 }, [chainKey]);

 if (!stableSeasons || stableSeasons.length < 2) return null;

 return (
 <section className="py-8 my-10 bg-[#121214] border border-white/10 rounded-md animate-in fade-in duration-700">
 <header className="mb-8 px-6 flex items-center justify-between">
 <h2 className="text-[18px] font-black text-white tracking-wide font-mono">
 {t('seasons.title')}
 </h2>
 <div className="flex items-center gap-2">
 <button onClick={() => scroll(-1)} className="p-2 rounded-full bg-white/5 text-white/40 hover:bg-white/10 hover:text-white transition-all">
 <ChevronLeft size={20} />
 </button>
 <button onClick={() => scroll(1)} className="p-2 rounded-full bg-white/5 text-white/40 hover:bg-white/10 hover:text-white transition-all">
 <ChevronRight size={20} />
 </button>
 </div>
 </header>

 <div ref={scrollRef} className="flex gap-4 overflow-x-auto pb-6 scrollbar-hide px-6">
 {stableSeasons.map((item, index) => {
 const cover = item.bannerImage || item.coverImage?.extraLarge || item.coverImage?.large || item.coverImage?.medium;
 const title = getTitle(item.title);
 return (
 <Link
 key={`${item.isMAL ? 'mal' : 'al'}-${item.id}`}
 ref={item.isActive ? activeRef : undefined}
 to={item.isActive ? "#" : `${getWatchUrl(item.id, item.title)}${item.isMAL ? '?mal=true' : ''}`}
 onClick={(e) => item.isActive && e.preventDefault()}
 className={`flex-shrink-0 relative group transition-all duration-500 rounded-[8px] overflow-hidden border ${item.isActive
 ? 'border-red-600 shadow-[0_0_0_1px_rgba(220,38,38,0.55)]'
 : 'border-white/15 hover:border-white/20'
 }`}
 style={{ width: '200px', height: '110px' }}
 >
 {/* Background Image — own poster, fully fitted, no black side gaps */}
 <div className="absolute inset-0 z-0 bg-gradient-to-br from-[#2a2a30] to-[#141416]">
 {cover && (
 <img
 src={cover}
 alt=""
 loading="lazy"
 onError={(e) => { e.currentTarget.style.display = 'none'; }}
 className={`w-full h-full object-cover transition-all duration-700 ${item.isActive ? 'scale-110 opacity-80' : 'opacity-40 group-hover:opacity-60'
 }`}
 />
 )}
 <div className={`absolute inset-0 bg-gradient-to-t ${item.isActive ? 'from-red-950/90 via-black/40 to-transparent' : 'from-black/90 via-black/20 to-transparent'}`} />
 </div>

 {/* Order number */}
 <div className={`absolute top-2 left-2 z-20 w-[22px] h-[22px] rounded-full flex items-center justify-center text-[11px] font-black font-mono ${item.isActive ? 'bg-red-600 text-white' : 'bg-black/65 text-white/80'}`}>
 {item.order || index + 1}
 </div>

 {/* Content Overlay */}
 <div className="absolute inset-0 z-10 flex flex-col items-center justify-end p-4">
 <h3 className={`text-[11px] font-black uppercase tracking-tight mb-1 text-center line-clamp-2 leading-tight transition-all ${item.isActive ? 'text-white' : 'text-white/60 group-hover:text-white'
 }`}>
 {title}
 </h3>

 {/* Episodes & Format Badge */}
 <div className={`px-3 py-0.5 rounded-full font-black text-[9px] uppercase tracking-wider transition-all font-mono
${item.isActive
 ? 'bg-red-600 text-white shadow-lg'
 : item.isUpcoming
 ? 'bg-yellow-500/20 text-yellow-400'
 : 'bg-white/10 text-white/40 group-hover:bg-white/20'
 }`}>
 {item.isActive ? '▶ Current • ' : ''}{item.isUpcoming ? 'Upcoming • ' : ''}
 {item.format && !['TV', 'TV_SHORT'].includes(item.format) ? `${item.format.replace('_', ' ')} • ` : ''}{(item.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : item.episodes ? `${item.episodes} Eps` : 'TBA Eps'}
 </div>
 </div>
 </Link>
 );
 })}
 </div>
 </section>
 );
}
