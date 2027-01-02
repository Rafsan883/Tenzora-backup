import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { Clock, BarChart2, CheckCircle2, Star, PlayCircle } from "lucide-react";
import AccountShell from "../components/account/AccountShell";
import "./AccountB.css";

const ANILIST_API = "https://graphql.anilist.co";

// --- Progress Bar Component ---
const ProgressBar = ({ label, value, max, color = "#ff2e63" }) => {
  const percentage = Math.round((value / max) * 100);
  return (
    <div className="tz-stats-bar flex items-center gap-4">
      <span title={label} className="tz-stats-bar-label text-sm text-[#888] w-32 shrink-0 truncate">{label}</span>
      <div className="tz-stats-track flex-1 h-2 bg-[#1a1a1a] rounded-full overflow-hidden">
        <div
          className="tz-stats-fill h-full rounded-full transition-all duration-700 relative"
          style={{
            width: `${percentage}%`,
            background: `linear-gradient(90deg, ${color}, ${color}dd)`
          }}
        >
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent animate-shine" />
        </div>
      </div>
      <span className="tz-stats-bar-value text-sm text-white font-medium w-16 shrink-0 text-right">{value} <span className="text-white/30">· {percentage}%</span></span>
    </div>
  );
};

// --- Simple Donut Chart Component ---
const SimpleDonut = ({ segments, size = 120 }) => {
  const radius = 35;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((s, seg) => s + seg.value, 0) || 1;

  const processed = [];
  let currentOffset = 0;
  for (const seg of segments) {
    const dash = (seg.value / total) * circumference;
    processed.push({ ...seg, dash, offset: -currentOffset });
    currentOffset += dash;
  }


  return (
    <div className="tz-stats-donut relative" style={{ width: size, height: size }}>
      <div className="absolute inset-0 blur-xl opacity-30" style={{ background: `radial-gradient(circle, ${segments[0]?.color || '#ff2e63'} 0%, transparent 70%)` }} />
      <svg width={size} height={size} viewBox="0 0 100 100" className="rotate-[-90deg] relative z-10">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="#1a1a1a" strokeWidth="18" />
        {processed.map((seg, i) => (
          <circle
            key={i}
            cx="50" cy="50" r={radius}
            fill="none"
            stroke={seg.color}
            strokeWidth="18"
            strokeDasharray={`${seg.dash} ${circumference}`}
            strokeDashoffset={seg.offset}
            strokeLinecap="butt"
            className="transition-all duration-700"
          />
        ))}
      </svg>
    </div>
  );
};

// --- Stat Card Component ---
const StatCard = ({ label, value, sub, icon: Icon, color = "#22d3ee" }) => (
  <div className="tz-stats-card group relative h-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/20">
    <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-transparent to-current opacity-10 blur-2xl" />
    <div className="absolute -top-10 -right-10 w-20 h-20 rounded-full" style={{ background: `${color}20`, filter: 'blur(40px)' }} />
    <div className="relative z-10">
      {Icon && <div className="tz-stats-card-icon mb-3 text-white/30 group-hover:text-white/60 transition-colors"><Icon size={24} strokeWidth={1.5} /></div>}
      <p className="tz-stats-card-label mb-2 text-[10px] uppercase tracking-[0.18em] text-white/40">{label}</p>
      <p className="tz-stats-card-value mb-1 text-3xl font-extrabold text-white">{value}</p>
      {sub && <p className="tz-stats-card-sub text-xs text-white/35">{sub}</p>}
    </div>
  </div>
);

const STATUS_COLORS = {
  Completed: "#22c55e",
  Watching: "#ff2e63",
  Planning: "#3b82f6",
  Dropped: "#6b7280",
  "On-Hold": "#f59e0b",
  Paused: "#f59e0b",
};

const GENRE_COLORS = ["#ff2e63", "#f97316", "#ff2e63", "#22c55e", "#06b6d4", "#8b5cf6", "#ec4899", "#14b8a6"];

// --- Animations ---
const styles = `
  @keyframes shine {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(200%); }
  }
  .animate-shine {
    animation: shine 3s infinite ease-in-out;
  }
`;

export default function Stats() {
  const { user, globalWatchlist, globalProgress } = useAuth();
  const navigate = useNavigate();
  const [animeDetails, setAnimeDetails] = useState({});
  const [anilistStats, setAnilistStats] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => { if (!user) navigate("/"); }, [user, navigate]);

  // Fetch data
  useEffect(() => {
    const fetchLocalDetails = async () => {
      const allIds = [...new Set([
        ...(globalWatchlist || []).map(w => w.animeId),
        ...(globalProgress || []).map(p => p.animeId)
      ])].filter(Boolean).map(Number).filter(n => !isNaN(n));
      if (allIds.length === 0) return;
      const query = `
        query ($idIn: [Int]) {
          Page(page: 1, perPage: 50) {
            media(idIn: $idIn, type: ANIME) {
              id genres episodes duration format
              coverImage { large }
              studios(isMain: true) { nodes { id name } }
            }
          }
        }
      `;
      const map = {};
      // Sequential batches: parallel bursts trip AniList rate limits and
      // used to leave Formats/Genres/Studios empty for large libraries.
      for (let i = 0; i < allIds.length; i += 50) {
        try {
          const res = await fetch(ANILIST_API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query, variables: { idIn: allIds.slice(i, i + 50) } })
          });
          if (!res.ok) continue;
          const json = await res.json();
          (json.data?.Page?.media || []).forEach(m => { map[String(m.id)] = m; });
        } catch { /* keep whatever batches succeeded */ }
      }
      if (Object.keys(map).length > 0) setAnimeDetails(map);
    };

    const run = async () => {
      try {
        if (user?.anilist?.accessToken && user?.anilist?.username) {
          const query = `
            query ($userName: String) {
              MediaListCollection(userName: $userName, type: ANIME) {
                lists {
                  entries {
                    score(format: POINT_10)
                    progress
                    status
                    media {
                      id duration episodes format genres
                      coverImage { large }
                      studios(isMain: true) { nodes { id name } }
                    }
                  }
                }
              }
            }
          `;
          const res = await fetch(ANILIST_API, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${user.anilist.accessToken}`
            },
            body: JSON.stringify({ query, variables: { userName: user.anilist.username } })
          });
          const json = res.ok ? await res.json() : null;
          const lists = json?.data?.MediaListCollection?.lists || [];
          const allEntries = lists.flatMap(l => l.entries || []);
          if (allEntries.length > 0) {
            setAnilistStats(allEntries);
          } else {
            // Connected but AniList returned nothing (expired token / empty
            // list): fall back to the local library instead of blank stats.
            await fetchLocalDetails();
          }
        } else {
          await fetchLocalDetails();
        }
      } catch (e) {
        console.error("Stats fetch error:", e);
      } finally {
        setLoading(false);
      }
    };
    run();
  }, [user, globalWatchlist, globalProgress]);

  // --- Compute Stats ---
  const isAnilistConnected = !!(user?.anilist?.accessToken && user?.anilist?.username) && (anilistStats?.length || 0) > 0;
  const watchlist = globalWatchlist || [];
  const progress = globalProgress || [];
  const alEntries = anilistStats || [];

  // Watch time
  const totalMinutes = isAnilistConnected
    ? alEntries.reduce((sum, e) => sum + (e.progress || 0) * (e.media?.duration || 24), 0)
    : progress.reduce((sum, p) => sum + (p.episode * (animeDetails[String(p.animeId)]?.duration || 24)), 0);
  const totalHours = Math.floor(totalMinutes / 60);
  const totalDays = Math.floor(totalHours / 24);

  // Completed / total
  const completedCount = isAnilistConnected
    ? alEntries.filter(e => e.status === "COMPLETED").length
    : watchlist.filter(w => w.status === "Completed").length;
  const totalInLibrary = isAnilistConnected ? alEntries.length : watchlist.length;

  // Avg score
  const scoredEntries = isAnilistConnected
    ? alEntries.filter(e => e.score > 0)
    : watchlist.filter(w => w.score > 0);
  const avgScore = scoredEntries.length > 0
    ? (scoredEntries.reduce((s, e) => s + (isAnilistConnected ? e.score : e.score), 0) / scoredEntries.length).toFixed(1)
    : "—";

  // Status breakdown
  const STATUS_MAP_AL = { CURRENT: "Watching", PLANNING: "Planning", COMPLETED: "Completed", DROPPED: "Dropped", PAUSED: "On-Hold", REPEATING: "Rewatching" };
  const statusGroups = {};
  if (isAnilistConnected) {
    alEntries.forEach(e => {
      const label = STATUS_MAP_AL[e.status] || e.status;
      statusGroups[label] = (statusGroups[label] || 0) + 1;
    });
  } else {
    watchlist.forEach(w => {
      const s = w.status || "Planning";
      statusGroups[s] = (statusGroups[s] || 0) + 1;
    });
  }
  const statusSegments = Object.entries(statusGroups)
    .map(([label, value]) => ({ label, value, color: STATUS_COLORS[label] || "#6b7280" }))
    .sort((a, b) => b.value - a.value);

  // Genre breakdown
  const genreCount = {};
  if (isAnilistConnected) {
    alEntries.forEach(e => e.media?.genres?.forEach(g => genreCount[g] = (genreCount[g] || 0) + 1));
  } else {
    const seen = new Set();
    watchlist.forEach(w => {
      seen.add(String(w.animeId));
      const genres = (w.genres && w.genres.length > 0) ? w.genres : animeDetails[String(w.animeId)]?.genres;
      genres?.forEach(g => genreCount[g] = (genreCount[g] || 0) + 1);
    });
    progress.forEach(pr => {
      if (seen.has(String(pr.animeId))) return;
      seen.add(String(pr.animeId));
      animeDetails[String(pr.animeId)]?.genres?.forEach(g => genreCount[g] = (genreCount[g] || 0) + 1);
    });
  }
  const topGenres = Object.entries(genreCount).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxGenreValue = topGenres[0]?.[1] || 1;

  // Studio breakdown
  const studioData = {}; // { name: { count: number, cover: string|null } }
  if (isAnilistConnected) {
    alEntries.forEach(e => {
      const cover = e.media?.coverImage?.large;
      e.media?.studios?.nodes?.forEach(s => {
        if (!studioData[s.name]) {
          studioData[s.name] = { count: 0, cover: cover || null };
        }
        studioData[s.name].count++;
      });
    });
  } else {
    const allTrackedIds = [...new Set([...watchlist.map(w => w.animeId), ...progress.map(p => p.animeId)])];
    allTrackedIds.forEach(id => {
      const detail = animeDetails[String(id)];
      const cover = detail?.coverImage?.large;
      detail?.studios?.nodes?.forEach(s => {
        if (!studioData[s.name]) {
          studioData[s.name] = { count: 0, cover: cover || null };
        }
        studioData[s.name].count++;
      });
    });
  }
  const topStudios = Object.entries(studioData).sort((a, b) => b[1].count - a[1].count).slice(0, 6);

  // Format breakdown
  const formatCount = {};
  if (isAnilistConnected) {
    alEntries.forEach(e => { if (e.media?.format) formatCount[e.media.format] = (formatCount[e.media.format] || 0) + 1; });
  } else {
    const allTrackedIds = [...new Set([...watchlist.map(w => w.animeId), ...progress.map(p => p.animeId)])];
    allTrackedIds.forEach(id => {
      const fmt = animeDetails[String(id)]?.format;
      if (fmt) formatCount[fmt] = (formatCount[fmt] || 0) + 1;
    });
  }
  const FORMAT_LABELS = { TV: "TV", TV_SHORT: "TV Short", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };
  const formatCovered = Object.values(formatCount).reduce((a, b) => a + b, 0);
  const topFormats = Object.entries(formatCount).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([label, value]) => [FORMAT_LABELS[label] || label.replace(/_/g, " "), value]);
  const maxFormatValue = topFormats[0]?.[1] || 1;

  if (!user) return null;

  return (
    <>
      <style>{styles}</style>
      <AccountShell footer>
        <div className="tz-stats tz-stats-head mb-6 rounded-[20px] border border-white/[0.08] bg-[#151517] px-7 py-7 shadow-[0_20px_60px_rgba(0,0,0,.16)]">
          <p className="tz-stats-eyebrow mb-3 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50"><span className="h-2 w-2 rounded-full bg-white/70" /> Account Overview</p>
          <h1 className="tz-stats-title text-[27px] font-extrabold tracking-[-0.04em] text-white">WATCH STATISTICS</h1>
          <p className="tz-stats-sub mt-1 text-[13px] text-white/45">Your anime journey overview, watch time, library status, and genre breakdown.</p>
        </div>

          {loading ? (
            <div className="tz-stats-loading flex flex-col items-center justify-center py-24">
              <div className="tz-stats-spinner w-10 h-10 border-2 border-[#333] border-t-discord-600 rounded-full animate-spin mb-4" />
              <p className="tz-stats-loading-text text-[#666]">Crunching your data...</p>
            </div>
          ) : totalInLibrary === 0 ? (
            <div className="tz-stats-empty flex flex-col items-center justify-center py-24 bg-gradient-to-br from-[#111] to-[#0f0f0f] border border-white/10 rounded-3xl max-w-md mx-auto text-center">
              <BarChart2 size={40} className="text-[#444] mb-4" />
              <h3 className="tz-stats-empty-title text-lg font-medium text-white mb-2">No Data Yet</h3>
              <p className="tz-stats-empty-text text-sm text-[#666] mb-6">Start watching and bookmarking anime to see your stats here!</p>
              <Link to="/browse" className="tz-stats-btn px-6 py-2 bg-gradient-to-r from-discord-600 to-discord-700 text-white rounded-lg text-sm font-medium hover:from-discord-700 hover:to-discord-800 transition-all shadow-lg">Explore Anime</Link>
            </div>
          ) : (
            <div className="tz-stats-body flex flex-col gap-6">

              {/* Top Stats Grid */}
              <div className="tz-stats-grid grid grid-cols-2 gap-4 md:grid-cols-4">
                <StatCard
                  label="Watch Time"
                  value={totalDays > 0 ? `${totalDays}d ${totalHours % 24}h` : `${totalHours}h`}
                  sub={`${totalMinutes.toLocaleString()} minutes`}
                  icon={Clock}
                  color="#ff2e63"
                />
                <StatCard
                  label="Completed"
                  value={completedCount}
                  sub={`${totalInLibrary} total`}
                  icon={CheckCircle2}
                  color="#22c55e"
                />
                <StatCard
                  label="Average Score"
                  value={avgScore}
                  sub={`${scoredEntries.length} rated`}
                  icon={Star}
                  color="#f59e0b"
                />
                <StatCard
                  label="Episodes Watched"
                  value={isAnilistConnected
                    ? alEntries.reduce((s, e) => s + (e.progress || 0), 0).toLocaleString()
                    : progress.reduce((s, p) => s + p.episode, 0).toLocaleString()}
                  sub={`${totalInLibrary} titles in library`}
                  icon={PlayCircle}
                  color="#3b82f6"
                />
              </div>

              {/* Two Column Section */}
              <div className="tz-stats-cols grid grid-cols-1 gap-6 md:grid-cols-2">
                {/* Library Status */}
                <div className="tz-stats-panel relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] p-7">
                  <div className="absolute top-0 right-0 w-40 h-40 bg-gradient-to-br from-discord-600/10 to-transparent rounded-full blur-2xl" />
                  <div className="relative z-10 flex flex-1 flex-col">
                    <h3 className="tz-stats-panel-title text-base font-medium text-white mb-8 flex items-center gap-2">
                      <div className="w-2 h-2 bg-discord-600 rounded-full animate-pulse" />
                      Library Status
                    </h3>
                    <div className="tz-stats-donut-row flex flex-1 items-center gap-8">
                      <div className="relative shrink-0">
                        <SimpleDonut segments={statusSegments} size={120} />
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                          <span className="tz-stats-donut-total text-3xl font-bold text-white">{totalInLibrary}</span>
                          <span className="tz-stats-donut-label text-xs text-[#666]">Total</span>
                        </div>
                      </div>
                      <div className="tz-stats-legend flex flex-col gap-4 flex-1">
                        {statusSegments.map((seg, i) => (
                          <div key={i} className="tz-stats-legend-row flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="tz-stats-legend-dot w-3 h-3 rounded-full" style={{ background: seg.color }} />
                              <span className="tz-stats-legend-label text-sm text-[#888]">{seg.label}</span>
                            </div>
                            <span className="tz-stats-legend-value text-sm text-white font-medium">{seg.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Format Breakdown */}
                <div className="tz-stats-panel relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] p-7">
                  <div className="absolute top-0 right-0 w-40 h-40 bg-gradient-to-br from-purple-600/10 to-transparent rounded-full blur-2xl" />
                  <div className="relative z-10 flex flex-1 flex-col">
                    <h3 className="tz-stats-panel-title text-base font-medium text-white mb-8 flex items-center gap-2">
                      <div className="w-2 h-2 bg-purple-600 rounded-full animate-pulse" />
                      Formats
                    </h3>
                    {topFormats.length > 0 ? (
                      <div className="tz-stats-bars flex flex-1 flex-col justify-between gap-5">
                        {topFormats.map(([label, value], i) => (
                          <ProgressBar
                            key={i}
                            label={label}
                            value={value}
                            max={maxFormatValue}
                            color={GENRE_COLORS[i % GENRE_COLORS.length]}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="tz-stats-none text-[#666] text-sm">Format (TV, Movie, OVA…) isn’t saved with your bookmarks — it loads from AniList metadata, which didn’t return data for these titles. Your library count above is still exact.</p>
                    )}
                    {topFormats.length > 0 && formatCovered < totalInLibrary && (
                      <p className="tz-stats-none mt-4 text-[#666] text-sm">Based on {formatCovered} of {totalInLibrary} titles with format data from AniList.</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Top Genres + Top Studios */}
              <div className="tz-stats-cols grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="tz-stats-panel relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] p-7">
                <div className="absolute top-0 right-0 w-40 h-40 bg-gradient-to-br from-yellow-600/10 to-transparent rounded-full blur-2xl" />
                <div className="relative z-10 flex flex-1 flex-col">
                  <h3 className="tz-stats-panel-title text-base font-medium text-white mb-8 flex items-center gap-2">
                    <div className="w-2 h-2 bg-yellow-600 rounded-full animate-pulse" />
                    Top Genres
                  </h3>
                  {topGenres.length > 0 ? (
                    <div className="tz-stats-bars flex flex-1 flex-col justify-between gap-5">
                      {topGenres.map(([label, value], i) => (
                        <ProgressBar
                          key={i}
                          label={label}
                          value={value}
                          max={maxGenreValue}
                          color={GENRE_COLORS[i % GENRE_COLORS.length]}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="tz-stats-none text-[#666] text-sm">No genres are saved on these bookmarks yet, and AniList metadata didn’t return any. Re-adding a title saves its genres, and they’ll show up here.</p>
                  )}
                </div>
              </div>

              {/* Top Studios */}
              <div className="tz-stats-panel relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] p-7">
                <div className="absolute top-0 right-0 w-40 h-40 bg-gradient-to-br from-green-600/10 to-transparent rounded-full blur-2xl" />
                <div className="relative z-10 flex flex-1 flex-col">
                  <h3 className="tz-stats-panel-title text-base font-medium text-white mb-8 flex items-center gap-2">
                    <div className="w-2 h-2 bg-green-600 rounded-full animate-pulse" />
                    Top Studios
                  </h3>
                  {topStudios.length > 0 ? (
                    <div className="tz-stats-studios grid flex-1 grid-cols-1 content-between gap-4">
                      {topStudios.map(([name, data], i) => (
                        <div
                          key={i}
                           className="tz-stats-studio flex cursor-pointer items-center gap-4 rounded-xl border border-white/[0.08] bg-[#0a0a0a] p-5 transition-all hover:scale-[1.01] hover:border-white/20"
                        >
                          <span className="tz-stats-studio-rank text-xl font-bold text-[#666] w-10">{i + 1}</span>
                          <div className="tz-stats-studio-cover w-14 h-14 rounded-xl overflow-hidden bg-[#2a2a2a] flex-shrink-0 shadow-lg">
                            {data.cover ? (
                              <img src={data.cover} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#666] font-bold text-2xl bg-gradient-to-br from-[#2a2a2a] to-[#1a1a1a]">
                                {name.charAt(0)}
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <span title={name} className="tz-stats-studio-name text-base text-white font-medium block truncate">{name}</span>
                            <span className="tz-stats-studio-count text-sm text-[#666]">{data.count} anime</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="tz-stats-none text-[#666] text-sm">Studio isn’t saved with your bookmarks — it loads from AniList metadata, which didn’t return data for these titles.</p>
                  )}
                </div>
              </div>
              </div>

            </div>
          )}
      </AccountShell>
    </>
  );
}
