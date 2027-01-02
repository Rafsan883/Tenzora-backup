import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { backendApi } from "../services/api";
import axios from "axios";
import Navbar from "../components/layout/Navbar";
import Footer from "../components/layout/Footer";
import { User, Calendar, PlayCircle, Clock, Heart, Eye, Tv, MessageCircle, Ban, Crown, Shield, ChevronLeft, ChevronRight } from "lucide-react";
import DecoratedAvatar from "../components/user/DecoratedAvatar";
import ManaSection, { manaRankOf } from "../components/mana/ManaSection.jsx"; // MANA_SERVER_V2
import "./AccountD.css";

export default function PublicProfile() {
 const { profileId } = useParams();
 const [profile, setProfile] = useState(null);
 const [watchlist, setWatchlist] = useState([]);
 const [recentProgress, setRecentProgress] = useState([]);
 const [recentComments, setRecentComments] = useState([]);
 const [activityFeed, setActivityFeed] = useState([]);
 const [isLoading, setIsLoading] = useState(true);
 const [error, setError] = useState(null);
 const [errorType, setErrorType] = useState(null);
 const [retryCount, setRetryCount] = useState(0);
 const [totalEpisodes, setTotalEpisodes] = useState(0);
 const [shareWatching, setShareWatching] = useState(false);

 const [activeTab, setActiveTab] = useState("overview");
 const [listPage, setListPage] = useState(1);
 const [activityPage, setActivityPage] = useState(1);
 const ITEMS_PER_PAGE = 24;
 const ACTIVITY_PER_PAGE = 10;

 const getRelativeTime = (dateString) => {
 if (!dateString) return "Unknown";
 const date = new Date(dateString);
 const now = new Date();
 const diffInSeconds = Math.floor((now - date) / 1000);
 
 if (diffInSeconds < 60) return `${diffInSeconds} seconds ago`;
 if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)} minutes ago`;
 if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)} hours ago`;
 return `${Math.floor(diffInSeconds / 86400)} days ago`;
 };

 useEffect(() => {
 const fetchProfile = async () => {
 try {
 setIsLoading(true);
 setError(null);
 setErrorType(null);
 const res = await backendApi.get(`/users/${profileId}`);
 
 if (res.data.success) {
 setProfile(res.data.profile);
 setRecentComments(res.data.recentComments || []);
 
 let list = res.data.watchlist || [];
 let progress = res.data.recentProgress || [];
 let comments = res.data.recentComments || [];

 const watchIds = list.map(w => parseInt(w.animeId)).filter(id => !isNaN(id));
 const progIds = progress.map(p => parseInt(p.animeId)).filter(id => !isNaN(id));
 const commIds = comments.map(c => parseInt(c.animeId)).filter(id => !isNaN(id));
 
 const allIds = [...new Set([...watchIds, ...progIds, ...commIds])];

 if (allIds.length > 0) {
 const query = `
 query ($ids: [Int]) {
 Page(page: 1, perPage: 50) {
 media(id_in: $ids, type: ANIME) {
 id
 title { romaji english }
 coverImage { large }
 bannerImage
 genres
 duration
 averageScore
 episodes
 }
 }
 }
 `;
 try {
 // Batch into chunks of 50 (AniList API limit)
 const mediaMap = {};
 const chunks = [];
 for (let i = 0; i < allIds.length; i += 50) {
 chunks.push(allIds.slice(i, i + 50));
 }
 
 const results = await Promise.all(
 chunks.map(chunk =>
 axios.post("https://graphql.anilist.co", {
 query,
 variables: { ids: chunk }
 }, { headers: { "Content-Type": "application/json", "Accept": "application/json" } })
 )
 );
 
 results.forEach(({ data }) => {
 const mediaList = data?.data?.Page?.media || [];
 mediaList.forEach(m => mediaMap[m.id] = m);
 });

 list = list.map(item => ({ ...item, anime: mediaMap[parseInt(item.animeId)] }));
 progress = progress.map(item => ({ ...item, type: 'progress', timestamp: item.updatedAt, anime: mediaMap[parseInt(item.animeId)] }));
 comments = comments.map(item => ({ ...item, type: 'comment', timestamp: item.createdAt, anime: mediaMap[parseInt(item.animeId)] }));
 } catch (e) {
 console.error("Failed to fetch AniList data for profile", e);
 }
 }

 const combined = [...progress, ...comments].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
 
 setWatchlist(list);
 setRecentProgress(progress);
 setRecentComments(comments);
 setActivityFeed(combined);
 setTotalEpisodes(res.data.stats?.totalEpisodesWatched || 0);
 setShareWatching(res.data.shareWatching === true);
 } else {
 setErrorType("not_found");
 setError(res.data.message || "User not found");
 }
 } catch (err) {
 console.error(err);
 if (err.response?.status === 404) {
 setErrorType("not_found");
 setError(err.response?.data?.message || "User not found");
 } else {
 setErrorType("fetch_error");
 setError(err.response?.data?.message || "Unable to load profile right now. Please try again.");
 }
 } finally {
 setIsLoading(false);
 }
 };

 if (profileId) fetchProfile();
 }, [profileId, retryCount]);

 if (isLoading) {
 return (
  <div className="tz-public min-h-screen bg-[#0a0a0a] font-sans">
 <Navbar />
 <div className="pp-loading flex-1 flex items-center justify-center">
 <div className="pp-spinner w-8 h-8 border-4 border-discord-600 border-t-transparent rounded-full animate-spin"></div>
 </div>
 </div>
 );
 }

 if (error || !profile) {
 const isFetchError = errorType === "fetch_error";
 return (
  <div className="tz-public min-h-screen bg-[#0a0a0a] font-sans">
 <Navbar />
 <div className="pp-error flex-1 flex flex-col items-center justify-center text-center p-6">
 <User size={48} className="text-white/10 mb-4" />
 <h2 className="text-xl font-bold text-white mb-2">{isFetchError ? "Failed to Load Profile" : "User Not Found"}</h2>
 <p className="text-white/40 text-sm mb-6">{error}</p>
 <div className="flex items-center gap-3">
 {isFetchError && (
 <button
 type="button"
 onClick={() => setRetryCount(c => c + 1)}
 className="px-5 py-2 bg-discord-600 text-white rounded font-bold uppercase tracking-widest text-[10px] hover:bg-discord-700 transition-colors"
 >
 Retry
 </button>
 )}
 <Link to="/" className={`px-5 py-2 rounded font-bold uppercase tracking-widest text-[10px] transition-colors ${isFetchError ? "bg-white/10 text-white hover:bg-white/20" : "bg-discord-600 text-white hover:bg-discord-700"}`}>
 Go Home
 </Link>
 </div>
 </div>
 </div>
 );
 }

 // PUBLIC_PROFILE_EXACT_V1: real stats/breakdowns from this user's watchlist.
 const genreCounts = {};
 watchlist.forEach((w) => {
 const gs = w.anime?.genres || w.genres || w.animeGenres || [];
 (Array.isArray(gs) ? gs : []).forEach((g) => {
 const name = typeof g === "string" ? g : g?.name;
 if (name) genreCounts[name] = (genreCounts[name] || 0) + 1;
 });
 });
 const topGenres = Object.entries(genreCounts)
 .map(([name, count]) => ({ name, count }))
 .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
 .slice(0, 6);
 const statusBucket = (s) => {
 const v = String(s || "").toLowerCase();
 if (v.includes("watch") || v.includes("current")) return "Watching";
 if (v.includes("complet")) return "Completed";
 if (v.includes("plan")) return "Planning";
 if (v.includes("hold") || v.includes("drop") || v.includes("pause")) return "On-Hold / Dropped";
 return null;
 };
 const distribution = ["Watching", "Completed", "Planning", "On-Hold / Dropped"].map((label) => ({
 label,
 count: watchlist.filter((w) => statusBucket(w.status) === label).length,
 }));
 const pct = (n) => (watchlist.length ? Math.round((n / watchlist.length) * 100) : 0);
 const durations = watchlist.map((w) => w.anime?.duration).filter((d) => d > 0);
 const avgDuration = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 24;
 const daysWatched = totalEpisodes ? (totalEpisodes * avgDuration) / 1440 : 0;
 const scores = watchlist.map((w) => {
 const own = Number(w.score ?? w.rating ?? w.userScore ?? 0);
 if (own > 0) return own > 10 ? own / 10 : own;
 return w.anime?.averageScore ? w.anime.averageScore / 10 : 0;
 }).filter((s) => s > 0);
 const meanScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
 const copyProfileUrl = async () => {
 try { await navigator.clipboard.writeText(window.location.href); } catch (e) { /* clipboard unavailable */ }
 };

 const tabs = [
 { id: "overview", label: "Overview" },
 { id: "watchlist", label: `Anime List (${watchlist.length})` },
 { id: "activity", label: `Activity (${activityFeed.length})` }
 ];

 return (
  <div className="tz-public min-h-screen bg-[#0a0a0a] font-sans text-white">
 <Navbar />

 {/* ===== HEADER / BANNER ===== */}
 <div className="pp-top w-full relative mt-[56px] sm:mt-[64px] md:mt-[80px]">
 {/* Banner */}
  <div className="pp-banner relative mx-4 h-36 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#11131a] sm:mx-6 sm:h-44 md:mx-auto md:h-52 md:max-w-[1200px]">
 {(() => {
   // Chosen banner wins; automatic = first saved title's wide banner.
   const chosen = profile.profileBanner?.image;
   const auto = watchlist.find((w) => w?.anime?.bannerImage)?.anime?.bannerImage;
   const cover = watchlist[0]?.anime?.coverImage?.large || watchlist[0]?.coverImage;
   if (chosen || auto) return (
     <>
       <img src={chosen || auto} alt="" className="pp-banner-img w-full h-full object-cover" />
       <div className="pp-banner-shade absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-[#050505]/70 to-transparent" />
     </>
   );
   if (cover) return (
     <>
       <img src={cover} alt="" className="pp-banner-img w-full h-full object-cover object-[center_30%]" />
       <div className="pp-banner-shade absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-[#050505]/70 to-transparent" />
     </>
   );
   return <div className="pp-banner-fallback absolute inset-0 bg-[radial-gradient(ellipse_at_50%_120%,rgba(90,110,180,0.25),transparent_60%),linear-gradient(180deg,#14161f,#0d0f16)]" />;
 })()}
 </div>

 {/* Profile Info */}
  <div className="pp-headwrap relative z-10 mx-auto -mt-12 max-w-[1200px] px-4 sm:-mt-16 sm:px-6 md:-mt-20">
  <div className="pp-head flex flex-col items-start gap-3 border-b border-white/[0.08] pb-4 sm:gap-4 sm:pb-6">
 {/* Avatar */}
 <div className="relative">
   <div className="pp-avatar h-20 w-20 shrink-0 overflow-visible rounded-full border-[3px] border-[#0a0a0a] bg-neutral-800 shadow-2xl ring-2 ring-white/10 sm:h-28 sm:w-28 sm:border-4 md:h-36 md:w-36">
  <DecoratedAvatar
    avatar={profile.avatar}
    userFrame={profile.userFrame}
    userTitle={profile.userTitle}
    sizeClassName="h-full w-full"
    fallbackText={profile.username}
    alt={profile.username}
    showTitle={false}
    className="rounded-full"
  />
 </div>
 {/* Crown for Admin/Mod */}
 {(profile.role === 'admin' || profile.role === 'moderator') && (
  <div className={`pp-role absolute -right-1 -top-1 rounded-full border-2 border-[#0a0a0a] p-1 shadow-lg ${
  profile.role === 'admin' ? 'bg-purple-600' : 'bg-cyan-500'
  }`}>
 {profile.role === 'admin' ? (
 <Crown size={14} fill="currentColor" />
 ) : (
 <Shield size={14} fill="currentColor" />
 )}
 </div>
 )}
 </div>
 
 {/* Name & Meta */}
 <div className="pp-namewrap flex-1 text-left mb-1 md:mb-3">
  <h1 className="pp-name mb-0.5 flex flex-wrap items-center gap-2.5 text-xl font-black tracking-tight text-white sm:mb-1 sm:text-2xl md:text-3xl lg:text-4xl">
 {profile.displayName || profile.username}
 {(() => { const rank = manaRankOf(profile.mana ?? profile.totalMana ?? 0).current; return (
 <span className={`inline-flex items-center gap-1 rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-0.5 text-[11px] font-bold ${rank.color}`}>{rank.icon} {rank.name}</span>
 ); })()}
 {profile.profileId === 'c34e7bbb' && (
 <span className="pp-badge px-2 py-0.5 bg-rose-600 text-white text-[10px] md:text-[12px] font-black uppercase tracking-wider rounded border border-rose-500/50 leading-none mt-1">RANDI KA BACCHA</span>
 )}
 </h1>
 <div className="pp-meta flex flex-wrap items-center gap-2 text-[12px] font-medium text-white/50 sm:text-[13px]">
 <span className="pp-chip">@{profile.username}</span>
 {(profile.userTitle?.item_name || profile.userTitle?.name || (typeof profile.userTitle === 'string' ? profile.userTitle : null)) && (
 <><span className="pp-dot">•</span><span className="pp-chip inline-flex items-center gap-1 rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-0.5 text-[11px] font-bold text-cyan-200">{profile.userTitle?.item_name || profile.userTitle?.name || profile.userTitle}</span></>
 )}
 <span className="pp-dot">•</span>
 <span className="pp-chip">here since {new Date(profile.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
 </div>
 {profile.bio ? <p className="mt-2.5 max-w-[640px] text-[13.5px] leading-relaxed text-white/65">{profile.bio}</p> : null}
 </div>
 </div>
 
 <div className="pp-actions flex flex-col items-start gap-2.5 pb-1 pt-1">
 <button type="button" onClick={copyProfileUrl} className="pp-copy rounded-lg border border-white/10 bg-white/[0.06] px-4 py-2 text-[13px] font-bold text-white transition-colors hover:bg-white/[0.12]">⧉&nbsp; Copy profile URL</button>
 </div>
 {/* MANA_SERVER_V2: Mana rank ladder (approved preview) */}
 <ManaSection profile={profile} />
 {/* Tabs - horizontal scroll on mobile */}
 <div className="pp-tabs flex items-center gap-2 sm:gap-3 pt-3 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
 {tabs.map(t => {
 return (
 <button
 key={t.id}
 onClick={() => setActiveTab(t.id)}
 className={`pp-tab whitespace-nowrap rounded-lg px-3.5 py-2 text-[12px] font-bold transition-colors sm:text-[13px] ${activeTab === t.id ? "bg-white text-[#111]" : "border border-white/10 bg-white/[0.04] text-white/55 hover:text-white"}`}
 >
 {t.label}
 </button>
 );
 })}
 </div>
 </div>
 </div>

 {/* ===== CONTENT AREA ===== */}
  <div className="pp-content mx-auto w-full max-w-[1200px] flex-1 px-4 py-5 sm:px-6 sm:py-8">
 
 {/* BAN BANNER */}
 {profile?.banUntil && new Date(profile.banUntil) > new Date() && (
 <div className="pp-ban mb-6 p-4 rounded-xl bg-discord-500/10 border border-discord-500/20 text-discord-400 flex items-start gap-3">
 <div className="mt-0.5"><Ban size={18} /></div>
 <div>
 <h4 className="font-bold text-sm">Account Restricted</h4>
 <p className="text-xs text-discord-400/80 mt-1">
 This user is currently banned from commenting until {new Date(profile.banUntil).toLocaleString()} 
 {profile.bannedByRole ? ` by ${profile.bannedByRole}.` : '.'}
 </p>
 </div>
 </div>
 )}
 
 {/* OVERVIEW TAB */}
 {activeTab === "overview" && !shareWatching && (
 <div className="pp-panel rounded-2xl border border-white/[0.08] bg-[#0b0c0e] p-8 text-center">
 <p className="text-sm text-white/50">This user keeps what they watch private.</p>
 </div>
 )}
 {activeTab === "overview" && shareWatching && (
 <div className="pp-overview space-y-4 sm:space-y-6">
 <div className="pp-panel rounded-2xl border border-white/[0.08] bg-[#0b0c0e] p-5 sm:p-6">
 <h3 className="pp-panel-title text-lg font-bold text-white sm:text-xl">Watching Statistics</h3>
 <div className="pp-stats-grid mt-4 grid grid-cols-2 gap-3 sm:gap-4">
 {[
 ["TOTAL ANIME", watchlist.length.toLocaleString()],
 ["EPISODES", totalEpisodes.toLocaleString()],
 ["DAYS WATCHED", daysWatched.toFixed(1)],
 ["MEAN SCORE", meanScore ? meanScore.toFixed(1) : "—"],
 ].map(([label, value]) => (
 <div key={label} className="pp-stat rounded-xl border border-white/[0.07] bg-[#101114] px-4 py-3.5">
 <div className="pp-stat-label text-[10px] font-bold uppercase tracking-widest text-white/40">{label}</div>
 <div className="pp-stat-value mt-1 text-xl font-black text-white sm:text-2xl">{value}</div>
 </div>
 ))}
 </div>
 </div>
 <div className="pp-overview-grid grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-[1.9fr_1fr]">
 <div className="pp-panel rounded-2xl border border-white/[0.08] bg-[#0b0c0e] p-5 sm:p-6">
 <h3 className="pp-panel-title text-lg font-bold text-white sm:text-xl">Genre Breakdown</h3>
 <p className="pp-panel-sub mt-1 text-[13px] text-white/45">Top genres calculated from {watchlist.length} anime in list</p>
 {topGenres.length > 0 ? (
 <div className="pp-genre-list mt-5 space-y-4">
 {topGenres.map((g) => (
 <div key={g.name} className="pp-genre-row">
 <div className="pp-genre-head flex items-center justify-between gap-3">
 <span className="pp-genre-name text-sm font-bold text-white">{g.name}</span>
 <span className="pp-genre-count text-[13px] text-white/45">{g.count} · {pct(g.count)}%</span>
 </div>
 <div className="pp-genre-track mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.08]">
 <div className="pp-genre-fill h-full rounded-full bg-cyan-400" style={{ width: `${topGenres[0].count ? (g.count / topGenres[0].count) * 100 : 0}%` }} />
 </div>
 </div>
 ))}
 </div>
 ) : (
 <p className="pp-empty-text py-16 text-center text-sm text-white/40">No genre data available yet.</p>
 )}
 </div>
 <div className="pp-panel rounded-2xl border border-white/[0.08] bg-[#0b0c0e] p-5 sm:p-6">
 <div className="flex flex-wrap items-start justify-between gap-2">
 <div>
 <h3 className="pp-panel-title text-lg font-bold text-white sm:text-xl">Watchlist Distribution</h3>
 <p className="pp-panel-sub mt-1 text-[13px] text-white/45">Status breakdown across catalog</p>
 </div>
 <span className="pp-chip-count rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[12px] font-bold text-white/80">{watchlist.length} Titles</span>
 </div>
 <div className="pp-dist-list mt-5 space-y-2.5">
 {distribution.map((row) => (
 <div key={row.label} className="pp-dist-row flex items-center gap-3 rounded-lg border border-white/[0.07] bg-[#121318] px-3.5 py-3">
 <span className="pp-dist-dot h-2.5 w-2.5 shrink-0 bg-white/80" />
 <span className="pp-dist-label flex-1 text-sm font-bold text-white">{row.label}</span>
 <span className="pp-dist-count text-sm font-black text-white">{row.count}</span>
 <span className="pp-dist-pct w-9 text-right text-[13px] text-white/40">{pct(row.count)}%</span>
 </div>
 ))}
 </div>
 <button type="button" onClick={() => setActiveTab("watchlist")} className="pp-explore mt-3 w-full rounded-lg bg-white/[0.14] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-white/[0.2]">
 Explore Watchlist ↗
 </button>
 </div>
 </div>
 </div>
 )}

 {/* WATCHLIST TAB */}
 {activeTab === "watchlist" && (() => {
 const totalListPages = Math.ceil(watchlist.length / ITEMS_PER_PAGE);
 const paginatedList = watchlist.slice((listPage - 1) * ITEMS_PER_PAGE, listPage * ITEMS_PER_PAGE);
 return (
 <div>
 {watchlist.length > 0 ? (
 <>
 <div className="pp-grid grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 sm:gap-3 md:gap-4">
 {paginatedList.map(w => (
 <Link key={w.animeId} to={`/watch/${w.animeId}`} className="pp-card group relative aspect-[2/3] rounded-md sm:rounded-lg overflow-hidden bg-white/5">
 {(w.anime?.coverImage?.large || w.coverImage) && (
 <img src={w.anime?.coverImage?.large || w.coverImage} alt="" className="pp-card-img w-full h-full object-cover transition-transform duration-500 group-hover:scale-110" />
 )}
 <div className="pp-card-shade absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-transparent" />
 <div className="pp-card-meta absolute bottom-0 left-0 right-0 p-1.5 sm:p-2.5">
  <div className="pp-card-status mb-0.5 text-[8px] font-bold uppercase tracking-wider text-cyan-300 sm:text-[10px]">{w.status}</div>
 <div className="pp-card-title text-[10px] sm:text-xs font-bold truncate leading-tight">{w.anime?.title?.english || w.anime?.title?.romaji || w.title || "Unknown"}</div>
 </div>
 </Link>
 ))}
 </div>
 {totalListPages > 1 && (
 <div className="pp-pager flex items-center justify-center gap-2 mt-6">
 <button
 onClick={() => { setListPage(p => Math.max(1, p - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 disabled={listPage === 1}
 className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
 >
 <ChevronLeft size={16} />
 </button>
 {Array.from({ length: totalListPages }, (_, i) => i + 1)
 .filter(p => p === 1 || p === totalListPages || Math.abs(p - listPage) <= 2)
 .reduce((acc, p, i, arr) => {
 if (i > 0 && p - arr[i - 1] > 1) acc.push('...');
 acc.push(p);
 return acc;
 }, [])
 .map((p, i) =>
 p === '...' ? (
 <span key={`dot-${i}`} className="px-1 text-white/30 text-sm">...</span>
 ) : (
 <button
 key={p}
 onClick={() => { setListPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 className={`min-w-[32px] h-8 rounded-lg text-xs font-bold transition-colors ${
 listPage === p
 ? 'bg-discord-600 text-white'
 : 'bg-white/5 border border-white/10 text-white/60 hover:bg-white/10'
 }`}
 >
 {p}
 </button>
 )
 )}
 <button
 onClick={() => { setListPage(p => Math.min(totalListPages, p + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 disabled={listPage === totalListPages}
 className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
 >
 <ChevronRight size={16} />
 </button>
 </div>
 )}
 </>
 ) : (
 <div className="pp-empty text-center py-16 sm:py-20 text-white/40">
 <Heart size={36} className="mx-auto mb-3 opacity-20" />
 <p className="text-sm">This user's watchlist is empty.</p>
 </div>
 )}
 </div>
 );
 })()}

 {/* ACTIVITY TAB */}
 {activeTab === "activity" && (() => {
 const totalActivityPages = Math.ceil(activityFeed.length / ACTIVITY_PER_PAGE);
 const paginatedActivity = activityFeed.slice((activityPage - 1) * ACTIVITY_PER_PAGE, activityPage * ACTIVITY_PER_PAGE);
 return (
 <div className="pp-activity max-w-3xl mx-auto py-6">
 {activityFeed.length > 0 ? (
 <>
 <div className="pp-timeline relative border-l border-[#1d2721] ml-4 sm:ml-6 pl-6 sm:pl-8 space-y-8">
 {paginatedActivity.map(item => (
 <div key={item._id} className="relative">
 {/* Timeline Dot with Icon */}
 <div className="pp-act-dot absolute -left-[38px] sm:-left-[46px] top-0 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#0a0a0a] border border-[#1d2721] flex items-center justify-center z-10">
 <div className="pp-act-dot-in w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#112a1e] flex items-center justify-center">
 {item.type === 'progress' ? (
 <Eye size={12} className="text-[#2bd966]" />
 ) : (
 <MessageCircle size={12} className="text-[#2bd966]" />
 )}
 </div>
 </div>

 <div className="flex flex-col">
 <div className="pp-act-time flex items-center gap-1.5 text-white/50 text-[11px] sm:text-xs font-medium mb-1.5">
 <Clock size={12} />
 <span>{getRelativeTime(item.timestamp)}</span>
 </div>
 
 {item.type === 'progress' ? (
 <div className="pp-act-text text-[13px] sm:text-sm text-white/80">
 <span className="font-bold text-white">{profile.displayName || profile.profileId || profile.username}</span>
 {" watched episode "}
 <span className="font-bold">{item.episode}</span>
 {" of "}
 <Link to={`/watch/${item.animeId}?ep=${item.episode}`} className="pp-act-link text-[#2bd966] hover:underline font-medium">
 {item.anime?.title?.english || item.anime?.title?.romaji || item.title || "Anime"}
 </Link>
 </div>
 ) : (
 <div>
 <div className="pp-act-text text-[13px] sm:text-sm text-white/80 mb-2">
 <span className="font-bold text-white">{profile.displayName || profile.profileId || profile.username}</span>
 {" commented on episode "}
 <span className="font-bold">{item.episodeNumber}</span>
 {" of "}
 <Link to={`/watch/${item.animeId}?ep=${item.episodeNumber}`} className="pp-act-link text-[#2bd966] hover:underline font-medium">
 {item.anime?.title?.english || item.anime?.title?.romaji || item.title || "Anime"}
 </Link>
 </div>
 <div className="pp-act-quote bg-white/[0.03] border border-white/10 rounded-lg p-3 text-sm text-white/70 italic inline-block w-full">
 "{item.content}"
 </div>
 </div>
 )}
 </div>
 </div>
 ))}
 </div>
 {totalActivityPages > 1 && (
 <div className="pp-pager flex items-center justify-center gap-2 mt-10">
 <button
 onClick={() => { setActivityPage(p => Math.max(1, p - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 disabled={activityPage === 1}
 className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
 >
 <ChevronLeft size={16} />
 </button>
 {Array.from({ length: totalActivityPages }, (_, i) => i + 1)
 .filter(p => p === 1 || p === totalActivityPages || Math.abs(p - activityPage) <= 2)
 .reduce((acc, p, i, arr) => {
 if (i > 0 && p - arr[i - 1] > 1) acc.push('...');
 acc.push(p);
 return acc;
 }, [])
 .map((p, i) =>
 p === '...' ? (
 <span key={`dot-${i}`} className="px-1 text-white/30 text-sm">...</span>
 ) : (
 <button
 key={p}
 onClick={() => { setActivityPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 className={`min-w-[32px] h-8 rounded-lg text-xs font-bold transition-colors ${
 activityPage === p
 ? 'bg-discord-600 text-white'
 : 'bg-white/5 border border-white/10 text-white/60 hover:bg-white/10'
 }`}
 >
 {p}
 </button>
 )
 )}
 <button
 onClick={() => { setActivityPage(p => Math.min(totalActivityPages, p + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
 disabled={activityPage === totalActivityPages}
 className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
 >
 <ChevronRight size={16} />
 </button>
 </div>
 )}
 </>
 ) : (
 <p className="pp-empty-text text-center text-white/40 py-10 text-sm">No recent activity.</p>
 )}
 </div>
 );
 })()}

 </div>
 <Footer />
 </div>
 );
}
