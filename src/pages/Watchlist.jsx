import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { getWatchlist, clearWatchlist } from "../services/watchlistService";
import { syncAnilist } from "../services/authService";
import { RefreshCw, Trash2, Bookmark, X, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import AccountShell from "../components/account/AccountShell";
import "./Sectors.css";
import "./AccountA.css";

const PAGE_SIZE = 24;
const SORT_OPTIONS = [
  { value: "default", label: "Default order" },
  { value: "title-asc", label: "Title A–Z" },
  { value: "title-desc", label: "Title Z–A" },
  { value: "progress", label: "Most progress" },
  { value: "recent", label: "Recently added" },
];
const STATUS_DOT = { Watching: "#ff2e63", Completed: "#22c55e", Planning: "#3b82f6", "On-Hold": "#f59e0b", Paused: "#f59e0b", Dropped: "#6b7280" };

export default function Watchlist() {
  const { user, globalWatchlist, setGlobalWatchlist } = useAuth();
  const navigate = useNavigate();

  const watchlist = globalWatchlist;
  const setWatchlist = setGlobalWatchlist;
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("All");
  
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const [syncCooldown, setSyncCooldown] = useState(() => {
    const lastSync = localStorage.getItem('lastAnilistSync');
    if (lastSync) {
      const diff = Math.floor((Date.now() - parseInt(lastSync)) / 1000);
      if (diff < 30) return 30 - diff;
    }
    return 0;
  });

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("default");
  const [sortOpen, setSortOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [showClearModal, setShowClearModal] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const handleClearAll = async () => {
    setIsClearing(true);
    try {
      const res = await clearWatchlist();
      if (res.success) {
        setWatchlist([]);
        setShowClearModal(false);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsClearing(false);
    }
  };

  useEffect(() => {
    let timer;
    if (syncCooldown > 0) {
      timer = setInterval(() => setSyncCooldown(prev => prev - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [syncCooldown]);

  const handleSync = async () => {
    if (syncCooldown > 0) return;
    if (!user?.anilist?.username) {
      setSyncError({ type: 'auth', message: 'Please connect your AniList account in Settings first to import your bookmarks.' });
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    try {
      const res = await syncAnilist();
      if (res.success) {
        localStorage.setItem('lastAnilistSync', Date.now().toString());
        window.location.reload();
      } else {
        setSyncError({ type: 'error', message: res.message || "Failed to sync with AniList. Please try again later." });
      }
    } catch (e) {
      console.error(e);
      setSyncError({ type: 'error', message: "An unexpected error occurred during sync." });
    } finally {
      setIsSyncing(false);
    }
  };

  const subTabs = ["All", "Watching", "On-Hold", "Planning", "Completed", "Dropped"];

  useEffect(() => {
    let active = true;
    if (!user) {
      navigate("/");
      return;
    }
    const fetchWatchlist = async () => {
      const res = await getWatchlist();
      if (active && res.success) {
        setWatchlist(res.watchlist || []);
      }
      if (active) setIsLoading(false);
    };
    fetchWatchlist();
    return () => { active = false; };
  }, [user, navigate, setWatchlist]);

  const tabCounts = useMemo(() => {
    const counts = { All: watchlist.length };
    watchlist.forEach(item => { counts[item.status] = (counts[item.status] || 0) + 1; });
    return counts;
  }, [watchlist]);

  const filteredWatchlist = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = watchlist.filter(item =>
      (activeTab === "All" || item.status === activeTab) &&
      (!q || (item.title || "").toLowerCase().includes(q))
    );
    const sorted = [...list];
    if (sort === "title-asc") sorted.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    else if (sort === "title-desc") sorted.sort((a, b) => (b.title || "").localeCompare(a.title || ""));
    else if (sort === "progress") sorted.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    else if (sort === "recent") sorted.sort((a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0));
    return sorted;
  }, [watchlist, activeTab, query, sort]);

  const pageCount = Math.max(1, Math.ceil(filteredWatchlist.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pagedWatchlist = filteredWatchlist.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pageNumbers = useMemo(() => {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
    const nums = [...new Set([1, safePage - 1, safePage, safePage + 1, pageCount])].filter(n => n >= 1 && n <= pageCount).sort((a, b) => a - b);
    return nums.flatMap((n, i) => (i > 0 && n - nums[i - 1] > 1 ? ["…", n] : [n]));
  }, [pageCount, safePage]);

  // Loading return must stay AFTER every hook above: returning earlier
  // changes the hook count once loading finishes (React error #310).
  if (isLoading) {
    return (
      <AccountShell contentClassName="tz-bookmark">
        <div className="flex min-h-[50vh] items-center justify-center">
          <div className="w-8 h-8 border-4 border-discord-600 border-t-transparent rounded-full animate-spin"></div>
        </div>
      </AccountShell>
    );
  }

  return (
    <AccountShell contentClassName="tz-bookmark">
      <div className="tz-later">
        {/* Sync Error Notice */}
        {syncError && (
          <div className="mb-6 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            <span>{syncError.message}</span>
            <button onClick={() => setSyncError(null)} className="text-red-400 hover:text-red-300">
              <X size={16} />
            </button>
          </div>
        )}

        <div className="mb-6 flex flex-col justify-between gap-5 rounded-[20px] border border-white/[0.08] bg-[#151517] px-7 py-6 shadow-[0_20px_60px_rgba(0,0,0,.16)] sm:flex-row sm:items-center">
          <div>
            <h1 className="text-[25px] font-extrabold tracking-[-0.04em] text-white">BOOKMARKS</h1>
            <p className="mt-1 text-[13px] text-white/45">Manage your anime watchlist, track completion status, and organize favorites.</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs font-bold text-white/55">
              {filteredWatchlist.length === watchlist.length ? watchlist.length : `${filteredWatchlist.length} / ${watchlist.length}`}
            </span>
            <button
              onClick={handleSync}
              disabled={isSyncing || syncCooldown > 0}
              className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-white/65 transition-all hover:bg-white/[0.1] hover:text-white disabled:opacity-50"
            >
              <RefreshCw size={14} className={isSyncing ? "animate-spin" : ""} />
              {isSyncing ? "Syncing..." : syncCooldown > 0 ? `Wait ${syncCooldown}s` : "Sync AniList"}
            </button>
            {watchlist.length > 0 && (
              <button
                onClick={() => setShowClearModal(true)}
                className="flex items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-red-400 transition-all hover:bg-red-500 hover:text-white"
              >
                <Trash2 size={14} /> Clear All
              </button>
            )}
          </div>
        </div>

        {/* Categories (Sub Nav) */}
        <div className="mb-5 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#151517] p-1 scrollbar-hide">
          <div className="flex min-w-max items-center gap-1">
            {subTabs.map(tab => (
              <button
                key={tab}
                onClick={() => { setActiveTab(tab); setPage(1); }}
                className={`relative rounded-lg px-4 py-2.5 text-[13px] font-bold whitespace-nowrap transition-all ${
                  activeTab === tab ? "bg-white text-[#111]" : "text-white/40 hover:bg-white/[0.05] hover:text-white/80"
                }`}
              >
                {tab}
                <span className={`ml-1.5 text-[11px] ${activeTab === tab ? "text-black/45" : "text-white/30"}`}>{tabCounts[tab] || 0}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Search + sort */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative flex-1">
            <Search size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/35" />
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Search your bookmarks…"
              className="w-full rounded-full border border-white/[0.08] bg-[#151517] py-2.5 pl-11 pr-10 text-[13px] text-white placeholder:text-white/30 outline-none transition-colors focus:border-[#ff2e63]/50"
            />
            {query && (
              <button onClick={() => { setQuery(""); setPage(1); }} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-white/40 transition-colors hover:text-white">
                <X size={14} />
              </button>
            )}
          </label>
          <div className="relative shrink-0">
            <button
              onClick={() => setSortOpen(o => !o)}
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              className="flex w-full items-center justify-between gap-3 rounded-full border border-white/[0.08] bg-[#151517] px-4 py-2.5 text-[13px] font-bold text-white/70 transition-colors hover:text-white sm:w-auto"
            >
              {SORT_OPTIONS.find(o => o.value === sort)?.label}
              <ChevronDown size={14} className={`text-white/40 transition-transform ${sortOpen ? "rotate-180" : ""}`} />
            </button>
            {sortOpen && (
              <>
                <button aria-hidden="true" tabIndex={-1} onClick={() => setSortOpen(false)} className="fixed inset-0 z-10 cursor-default" />
                <div role="listbox" className="absolute right-0 z-20 mt-2 w-48 overflow-hidden rounded-2xl border border-white/10 bg-[#151517]/95 p-1 shadow-[0_20px_60px_rgba(0,0,0,.5)] backdrop-blur-xl">
                  {SORT_OPTIONS.map(opt => (
                    <button
                      key={opt.value}
                      role="option"
                      aria-selected={sort === opt.value}
                      onClick={() => { setSort(opt.value); setPage(1); setSortOpen(false); }}
                      className={`block w-full rounded-xl px-3.5 py-2 text-left text-[13px] font-bold transition-colors ${sort === opt.value ? "bg-white text-[#111]" : "text-white/55 hover:bg-white/[0.06] hover:text-white"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Category Label (Senpaiflix Style) */}
        <div className="mb-5 flex items-center gap-2">
          <div className="h-1.5 w-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,.8)]" />
          <h2 className="text-sm font-bold text-cyan-300">
            {activeTab === "All" ? "All Anime" : activeTab}
          </h2>
          <span className="text-white/30 text-xs ml-auto font-medium">
            {filteredWatchlist.length === 0 ? "0 titles" : `Showing ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filteredWatchlist.length)} of ${filteredWatchlist.length} titles`}
          </span>
        </div>

        {/* Anime Grid */}
        {filteredWatchlist.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[20px] border border-white/[0.08] bg-[#151517] py-24 shadow-xl">
            <Bookmark size={32} className="mb-4 text-white/20" />
            <h2 className="mb-2 text-lg font-black uppercase text-white">{query ? "No Matches" : "Empty Bookmarks"}</h2>
            <p className="text-white/30 text-[12px] max-w-xs text-center">
              {query ? `Nothing in ${activeTab === "All" ? "your bookmarks" : activeTab} matches “${query}”.` : "Add some anime to your Watch Later list to see them here!"}
            </p>
            {query && (
              <button onClick={() => { setQuery(""); setPage(1); }} className="mt-5 rounded-full bg-white px-5 py-2 text-[12px] font-bold uppercase tracking-wider text-[#111] transition-colors hover:bg-white/90">
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {pagedWatchlist.map((item) => {
              // Convert Watchlist item to AnimeCard prop structure
              const anime = {
                id: parseInt(item.animeId),
                title: { english: item.title, romaji: item.title, native: item.title },
                coverImage: { extraLarge: item.coverImage, large: item.coverImage, medium: item.coverImage },

                isProgress: true,
                episode: item.progress || 1,
                currentTime: item.currentTime
              };

              return (
                <div key={item.animeId} className="group relative min-h-[144px] overflow-hidden rounded-lg border border-white/[0.06] bg-[#18191d] transition-all duration-300 hover:-translate-y-0.5 hover:border-white/15 hover:bg-[#1b1c21]">
                  <Link to={`/watch/${anime.id}`} className="flex h-full min-h-[144px]">
                    <img src={anime.coverImage.large} alt={anime.title.english} className="h-[144px] w-[104px] shrink-0 object-cover brightness-90 transition duration-500 group-hover:brightness-105" />
                    <div className="flex min-w-0 flex-1 flex-col justify-between p-5">
                      <div className="flex items-start justify-between gap-4">
                        <h3 title={anime.title.english} className="line-clamp-2 text-[15px] font-extrabold leading-snug text-white/90">{anime.title.english}</h3>
                        <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-bold text-white/60">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_DOT[item.status] || "#6b7280" }} />
                          {item.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-bold text-white/40">
                        <span className="rounded bg-white/[0.06] px-3 py-2"><span className="mr-1 text-white/25">▣</span> EP {item.progress || 1}</span>
                        {(item.genres || []).slice(0, 2).map(g => (
                          <span key={g} title={g} className="max-w-[130px] truncate rounded bg-white/[0.06] px-3 py-2">{g}</span>
                        ))}
                      </div>
                    </div>
                  </Link>
                </div>
              );
            })}
          </div>
        )}

        {pageCount > 1 && (
          <nav aria-label="Bookmarks pages" className="mt-6 flex flex-wrap items-center justify-center gap-1.5">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={safePage === 1}
              aria-label="Previous page"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-[#151517] text-white/60 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronLeft size={15} />
            </button>
            {pageNumbers.map((n, i) => n === "…" ? (
              <span key={`gap-${i}`} className="px-1 text-white/30">…</span>
            ) : (
              <button
                key={n}
                onClick={() => setPage(n)}
                aria-current={safePage === n ? "page" : undefined}
                className={`h-9 min-w-9 rounded-full px-2 text-[13px] font-bold transition-colors ${safePage === n ? "bg-white text-[#111]" : "border border-white/[0.08] bg-[#151517] text-white/55 hover:text-white"}`}
              >
                {n}
              </button>
            ))}
            <button
              onClick={() => setPage(p => Math.min(pageCount, p + 1))}
              disabled={safePage === pageCount}
              aria-label="Next page"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-[#151517] text-white/60 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRight size={15} />
            </button>
          </nav>
        )}

        {/* Clear All Modal */}
        {showClearModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm px-4">
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#151517] p-6 shadow-2xl">
              <h3 className="text-xl font-bold mb-2">Clear Watch Later</h3>
              <p className="text-white/60 text-sm mb-6">
                Are you sure you want to clear your entire Watch Later list? This action cannot be undone.
              </p>
              <div className="flex gap-3 justify-end">
                <button
                  onClick={() => setShowClearModal(false)}
                  className="px-5 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-white/80 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleClearAll}
                  disabled={isClearing}
                  className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium transition-colors flex items-center gap-2"
                >
                  {isClearing ? <RefreshCw size={16} className="animate-spin" /> : <Trash2 size={16} />}
                  Yes, Clear All
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AccountShell>
  );
}
