import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { searchAnime } from "../services/api";
import { getWatchUrl } from "../utils/url";
import "./Landing.css";

const titleOf = (t) => (typeof t === "string" ? t : t?.english || t?.romaji || t?.native || "Unknown");
// Real poster from whichever provider answered (AniList/Jikan/backend shapes
// differ — some omit coverImage.medium), never a placeholder/mock image.
const posterOf = (a) => a?.coverImage?.medium || a?.coverImage?.large || a?.coverImage?.extraLarge
  || a?.cover || a?.poster || a?.image || a?.bannerImage || null;

// Landing page shown only at "/" (bare domain on any host serving this
// Pages project). "/home" goes straight to the app. All links are
// relative so tenzoraonline.cv, tenzoraa.pages.dev, tenzora.dpdns.org
// and any future domain behave identically.
const TITLES = ["One Piece", "Naruto", "Attack on Titan", "Demon Slayer", "Jujutsu Kaisen", "Bleach", "Dragon Ball Z", "Hunter x Hunter", "Fullmetal Alchemist", "Solo Leveling", "Frieren", "Death Note", "Vinland Saga", "Chainsaw Man", "Re:Zero", "Steins;Gate", "Code Geass", "Cowboy Bebop", "Evangelion", "Fairy Tail"];
const POPULAR = ["Frieren", "Solo Leveling", "One Piece", "Jujutsu Kaisen", "Chainsaw Man"];
// Masked TENZORA: a real official trailer (YouTube, muted autoplay) plays
// INSIDE the letters, clipped by an SVG text mask — like SenpaiFlix.
// Order is shuffled on every open, so each visit starts with a different
// popular anime, then cycles to the next trailer. AniList banner art is
// the poster shown until the video starts / if YouTube is blocked.
const SCENES = [
  ["One Piece", "bg9qC7wT6QA", "https://s4.anilist.co/file/anilistcdn/media/anime/banner/21-wf37VakJmZqs.jpg"],
  ["Jujutsu Kaisen", "p8uEJBTwXoc", "https://s4.anilist.co/file/anilistcdn/media/anime/banner/113415-jQBSkxWAAk83.jpg"],
  ["Demon Slayer", "6vMuWuWlW4I", "https://s4.anilist.co/file/anilistcdn/media/anime/banner/101922-33MtJGsUSxga.jpg"],
  ["Attack on Titan", "SlNpRThS9t8", "https://s4.anilist.co/file/anilistcdn/media/anime/banner/16498-8jpFCOcDmneX.jpg"],
  ["Frieren", "Iwr1aLEDpe4", "https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587-ivXNJ23SM1xB.jpg"],
  ["Solo Leveling", "LFWtIXTDyQA", "https://i.ytimg.com/vi/LFWtIXTDyQA/maxresdefault.jpg"],
];
const FALLBACK_SCENES = ["/landing/scene1.svg", "/landing/scene2.svg", "/landing/scene3.svg", "/landing/scene4.svg"];
const ACTIONS = [["Browse Anime", "/browse", "B"], ["Movies", "/browse?format=MOVIE", "M"], ["Airing Schedule", "/schedule", "S"], ["Watch Together", "/watch2gether", "W"], ["For You", "/for-you", "F"], ["Community", "/community", "C"]];
const CARDS = [
  ["01 / ANIME", "Anime Catalog", "Trending, newest and top rated series with sub & dub episodes.", "/browse"],
  ["02 / MOVIES", "Anime Movies", "Feature films and specials, from classics to the latest releases.", "/browse?format=MOVIE"],
  ["03 / SCHEDULE", "Airing Schedule", "See what airs today and what's coming next, day by day.", "/schedule"],
  ["04 / STORIES", "Stories", "Short stories and extras to enjoy between episodes.", "/stories"],
];
const STATS = [["9,400+", "Anime Titles"], ["Sub & Dub", "Every Episode"], ["Watch Together", "Synced Rooms"], ["Live", "Comments & Mana"]];
const FEATURES = [
  ["01", "▶", "For You picks", "Recommendations based on your own watchlist — View All for the full list of 96."],
  ["02", "◉", "Watch Together", "Create a room and watch the same episode, in sync, with friends."],
  ["03", "✦", "Mana & progress", "Watchlist, continue watching and Mana ranks saved to your profile."],
  ["04", "☰", "Live comments", "Episode comments synced across Home, episode page and profile."],
  ["05", "≣", "Full watch order", "Every season, movie and OVA in release order below the player."],
  ["06", "⌘", "Instant search", null],
];

export default function Landing() {
  const navigate = useNavigate();
  const rootRef = useRef(null);
  const palInputRef = useRef(null);
  const [compact, setCompact] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [palOpen, setPalOpen] = useState(false);
  const [palQuery, setPalQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [query, setQuery] = useState("");
  const [sugg, setSugg] = useState([]);
  const [suggOpen, setSuggOpen] = useState(false);
  const [suggLoading, setSuggLoading] = useState(false);
  const [suggSel, setSuggSel] = useState(-1);
  const searchRef = useRef(null);
  // Random popular-anime trailer order on each open; next trailer every 14s.
  const [sceneOrder] = useState(() => [...SCENES].sort(() => Math.random() - 0.5));
  const [sceneIdx, setSceneIdx] = useState(0);
  const [sceneOk, setSceneOk] = useState({});
  const [videoLive, setVideoLive] = useState(false);
  const ytHostRef = useRef(null);
  useEffect(() => {
    sceneOrder.forEach(([, , url]) => {
      const img = new Image();
      img.onload = () => setSceneOk((s) => ({ ...s, [url]: true }));
      img.src = url;
    });
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setSceneIdx((i) => i + 1), 14000);
    return () => clearInterval(t);
  }, [sceneOrder]);
  const scene = sceneOrder[sceneIdx % sceneOrder.length];
  const sceneUrl = (s, i) => (sceneOk[s[2]] ? s[2] : FALLBACK_SCENES[i % FALLBACK_SCENES.length]);
  const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // YouTube iframe stays INVISIBLE until the API reports PLAYING, so an
  // unavailable / embed-blocked / autoplay-blocked trailer can never show
  // its play icon or "Video unavailable" inside the letters — the animated
  // banner underneath is what shows instead. On error, skip to next scene.
  useEffect(() => {
    if (reducedMotion) return;
    setVideoLive(false);
    let player = null; let dead = false;
    const mount = () => {
      if (dead || !ytHostRef.current || !window.YT?.Player) return;
      ytHostRef.current.innerHTML = "";
      const el = document.createElement("div");
      ytHostRef.current.appendChild(el);
      player = new window.YT.Player(el, {
        videoId: sceneOrder[sceneIdx % sceneOrder.length][1],
        host: "https://www.youtube-nocookie.com",
        playerVars: { autoplay: 1, mute: 1, controls: 0, loop: 1, playlist: sceneOrder[sceneIdx % sceneOrder.length][1], playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, disablekb: 1, start: 4, fs: 0 },
        events: {
          onReady: (e) => { try { e.target.mute(); e.target.playVideo(); } catch { /* banner shows */ } },
          onStateChange: (e) => { if (e.data === window.YT.PlayerState.PLAYING) setVideoLive(true); },
          onError: () => { if (!dead) setSceneIdx((i) => i + 1); },
        },
      });
    };
    if (window.YT?.Player) mount();
    else {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); mount(); };
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        const sc = document.createElement("script");
        sc.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(sc);
      }
    }
    return () => { dead = true; try { player?.destroy(); } catch { /* noop */ } };
  }, [sceneIdx, sceneOrder, reducedMotion]);

  const items = useMemo(() => {
    const q = palQuery.trim().toLowerCase();
    const acts = ACTIONS.filter((a) => !q || a[0].toLowerCase().includes(q));
    const hits = TITLES.filter((t) => q && t.toLowerCase().includes(q)).slice(0, 6);
    const list = [
      ...acts.map((a) => ({ label: a[0], href: a[1], hint: a[2], section: "QUICK ACTIONS" })),
      ...hits.map((t) => ({ label: t, href: `/browse?search=${encodeURIComponent(t)}`, hint: "Anime" })),
    ];
    if (q && !hits.length) list.push({ label: `Search “${palQuery.trim()}”`, href: `/browse?search=${encodeURIComponent(palQuery.trim())}`, hint: "Enter" });
    return { list, hasActs: acts.length > 0 };
  }, [palQuery]);

  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setCompact(y > 60);
      setHidden((h) => (y > 700 && y > lastY + 4 ? true : y < lastY - 4 ? false : h));
      setShowTop(y > 600);
      lastY = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const els = rootRef.current?.querySelectorAll(".reveal") || [];
    const io = new IntersectionObserver((es) => es.forEach((e, i) => {
      if (e.isIntersecting) { e.target.style.transitionDelay = `${(i % 4) * 90}ms`; e.target.classList.add("in"); io.unobserve(e.target); }
    }), { threshold: 0.15 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || "");
      if ((e.key === "/" && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault(); setPalQuery(""); setSel(0); setPalOpen(true);
      } else if (e.key === "Escape") setPalOpen(false);
      else if (palOpen) {
        if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.list.length - 1)); }
        if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
        if (e.key === "Enter" && items.list[sel]) navigate(items.list[sel].href);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palOpen, items, sel, navigate]);

  useEffect(() => { if (palOpen) setTimeout(() => palInputRef.current?.focus(), 30); }, [palOpen]);

  // Live suggestions under the hero search (same searchAnime as Navbar).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setSugg([]); setSuggOpen(false); setSuggLoading(false); return; }
    setSuggLoading(true); setSuggOpen(true);
    let live = true;
    const t = setTimeout(async () => {
      try {
        const results = await searchAnime(q, {});
        if (live) { setSugg((results || []).slice(0, 8)); setSuggSel(-1); }
      } catch { if (live) setSugg([]); }
      if (live) setSuggLoading(false);
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  useEffect(() => {
    const onDoc = (e) => { if (searchRef.current && !searchRef.current.contains(e.target)) setSuggOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const onSearchKey = (e) => {
    if (!suggOpen) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setSuggSel((s) => Math.min(s + 1, sugg.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSuggSel((s) => Math.max(s - 1, -1)); }
    else if (e.key === "Escape") setSuggOpen(false);
    else if (e.key === "Enter" && suggSel >= 0 && sugg[suggSel]) {
      e.preventDefault(); navigate(getWatchUrl(sugg[suggSel].id, sugg[suggSel].title));
    }
  };

  const submitSearch = (e) => {
    e.preventDefault();
    navigate(query.trim() ? `/browse?search=${encodeURIComponent(query.trim())}` : "/browse");
  };

  return (
    <div className="tzl" ref={rootRef}>
      <div className="grid-bg" /><div className="glow" />
      <header className={`tzl-header${compact ? " compact" : ""}${hidden ? " hidden" : ""}`}>
        <Link className="logo" to="/home"><span className="word" style={{ backgroundImage: `url(${sceneUrl(scene, sceneIdx)})` }}>TENZORA</span></Link>
        <nav className="tzl-nav main">
          <Link to="/browse">Anime</Link>
          <Link to="/browse?format=MOVIE">Movies</Link>
          <Link to="/schedule">Schedule</Link>
          <Link to="/stories">Stories</Link>
        </nav>
        <div className="head-right">
          <span className="online"><span className="dot" />Live Comments on</span>
          <Link className="open" to="/home">Open App →</Link>
        </div>
      </header>
      <main className="tzl-main">
        <span className="pill"><i />ALL IN ONE · SUB &amp; DUB · WATCH TOGETHER</span>
        <div className="masked-wrap" aria-label="TENZORA">
          <div className="masked base" style={{ backgroundImage: `url(${sceneUrl(scene, sceneIdx)})` }}>TENZORA</div>
          <div key={`front-${sceneIdx}`} className="masked layer scene-front" aria-hidden="true"
            style={{ backgroundImage: `url(${sceneUrl(scene, sceneIdx)})` }}>TENZORA</div>
          {!reducedMotion && (
            <div className={`masked-video${videoLive ? " live" : ""}`} aria-hidden="true" ref={ytHostRef} />
          )}
          <div className="masked stroke" aria-hidden="true">TENZORA</div>
          <div className="scene-name" aria-hidden="true">{scene[0]}</div>
        </div>
        <h1 className="tzl-h1">Watch anime without distractions.</h1>
        <p className="sub">Sub &amp; dub episodes, synchronized Watch Together rooms, live comments, and your watchlist, progress and Mana — all in one place.</p>
        <div className="search-wrap" ref={searchRef}>
        <form className="search" onSubmit={submitSearch}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey}
            onFocus={() => { if (query.trim().length >= 2) setSuggOpen(true); }}
            placeholder="Search anime, movies, or studios..." autoComplete="off" aria-label="Search anime" />
          <span className="kbd">/</span><button type="submit">Search</button>
        </form>
        {suggOpen && (
          <div className="sugg" role="listbox" aria-label="Search suggestions">
            {suggLoading && !sugg.length ? (
              <div className="sugg-empty">Searching…</div>
            ) : sugg.length ? (<>
              {sugg.map((a, i) => (
                <Link key={a.id} className={`sugg-item${i === suggSel ? " sel" : ""}`} role="option" aria-selected={i === suggSel}
                  to={getWatchUrl(a.id, a.title)} onMouseEnter={() => setSuggSel(i)}>
                  {posterOf(a) && <img src={posterOf(a)} alt={titleOf(a.title)} loading="lazy" />}
                  <span className="sugg-meta">
                    <b>{titleOf(a.title)}</b>
                    <small>{[a.format || "TV", a.seasonYear, a.averageScore ? `★ ${a.averageScore}` : null].filter(Boolean).join(" · ")}</small>
                  </span>
                </Link>
              ))}
              <button type="button" className="sugg-all" onClick={submitSearch}>View all results for “{query.trim()}” →</button>
            </>) : (
              <div className="sugg-empty">No results for “{query.trim()}”
                <button type="button" className="sugg-all" onClick={submitSearch}>Search anyway →</button>
              </div>
            )}
          </div>
        )}
        </div>
        <div className="popular"><span>Popular:</span>
          {POPULAR.map((t) => <Link key={t} className="chip" to={`/browse?search=${encodeURIComponent(t)}`}>{t}</Link>)}
        </div>
        <div className="cta">
          <Link className="start" to="/home">▶&nbsp; Start Watching</Link>
          <Link className="ghost" to="/watch2gether">Watch Together</Link>
        </div>

        <section className="cards">
          {CARDS.map(([top, title, desc, href]) => (
            <Link key={top} className="card reveal" to={href}>
              <div className="top"><span>{top}</span><span className="arrow">↗</span></div>
              <h3>{title}</h3><p>{desc}</p>
            </Link>
          ))}
        </section>

        <div className="marquee" title="Hover to pause">
          <div className="track">
            {[0, 1].map((dup) => TITLES.map((t, i) => (
              <span key={`${dup}-${t}`} style={{ display: "contents" }}>
                <Link className={i % 2 ? "outline" : ""} to={`/browse?search=${encodeURIComponent(t)}`}
                  aria-hidden={dup === 1 || undefined} tabIndex={dup === 1 ? -1 : undefined}>{t}</Link><b>•</b>
              </span>
            )))}
          </div>
        </div>

        <section className="stats">
          {STATS.map(([b, s]) => <div key={s} className="stat reveal"><b>{b}</b><span>{s}</span></div>)}
        </section>

        <section className="features">
          <span className="eyebrow">WHY TENZORA</span>
          <div className="feat-head"><h2>Built for distraction-free viewing</h2>
            <p>Fast discovery, synchronized rooms, and progress that follows your account on every device.</p></div>
          <div className="feat-grid">
            {FEATURES.map(([num, icon, title, desc]) => (
              <div key={num} className="feat reveal"><div className="num">{num}</div><div className="icon">{icon}</div>
                <h3>{title}</h3>
                <p>{desc || <>Press <b>/</b> or <b>Ctrl+K</b> anywhere and jump straight to any title.</>}</p></div>
            ))}
          </div>
        </section>

        <section className="closing reveal">
          <h2>Your next episode is waiting.</h2>
          <p>Open TenZora and pick up right where you left off — watchlist, progress and Mana follow your account.</p>
          <Link className="start" to="/home">▶&nbsp; Start Watching</Link>
        </section>
      </main>
      <footer className="tzl-footer">
        <span><b style={{ color: "#fff" }}>TENZORA</b> — watch anime without distractions.</span>
        <nav>
          <Link to="/browse?sort=POPULARITY_DESC">Popular</Link>
          <Link to="/trending">Trending</Link>
          <Link to="/community">Community</Link>
          <Link to="/watchlist">Watch Later</Link>
          <Link to="/schedule">Schedule</Link>
        </nav>
      </footer>
      <button id="topBtn" className={showTop ? "show" : ""} aria-label="Back to top"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>↑</button>

      {palOpen && (
        <div id="palette" className="pal-open" role="dialog" aria-label="Search" onClick={(e) => { if (e.target === e.currentTarget) setPalOpen(false); }}>
          <div className="pal">
            <div className="pal-head">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#71717a" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
              <input ref={palInputRef} value={palQuery} onChange={(e) => { setPalQuery(e.target.value); setSel(0); }} placeholder="Search anime, movies..." autoComplete="off" />
              <span className="kbd">ESC</span>
            </div>
            <div>
              {items.hasActs && <div className="pal-sec">QUICK ACTIONS</div>}
              {items.list.map((it, i) => (
                <div key={`${it.label}-${i}`} className={`pal-item${i === sel ? " sel" : ""}`} onClick={() => navigate(it.href)}>
                  <span>{it.label}</span><span className="hint">{it.hint}</span>
                </div>
              ))}
              {!palQuery.trim() && <>
                <div className="pal-sec">TRENDING NOW</div>
                <div className="pal-chips">
                  {["Frieren", "Solo Leveling", "One Piece", "Jujutsu Kaisen"].map((t) =>
                    <Link key={t} className="chip" to={`/browse?search=${encodeURIComponent(t)}`}>{t}</Link>)}
                </div>
              </>}
            </div>
            <div className="pal-foot"><span>↑↓ Navigate</span><span>Enter Select</span><span>Esc Close</span></div>
          </div>
        </div>
      )}
    </div>
  );
}
