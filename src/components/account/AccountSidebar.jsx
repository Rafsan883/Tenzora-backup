import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";
import DecoratedAvatar from "../user/DecoratedAvatar";
import { useState, useRef, useEffect, useCallback } from "react"; // MANA_SERVER_V2
import { ManaModal, manaRankOf } from "../mana/ManaSection.jsx"; // MANA_SERVER_V2
import { updateMe } from "../../services/authService";
import "./AccountNav.css";
import {
  User,
  Clock3,
  Heart,
  Bell,
  Download,
  Settings,
  BarChart3,
  Palette,
  ExternalLink,
  Pencil,
  Shield,
  Crown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

const navItems = [
  { id: "profile", label: "Profile", icon: User, path: "/profile" },
  { id: "watching", label: "Continue Watching", icon: Clock3, path: "/watching" },
  { id: "bookmarks", label: "Bookmarks", icon: Heart, path: "/watchlist" },
  { id: "notifications", label: "Notifications", icon: Bell, path: "/notifications" },
  { id: "stats", label: "Stats", icon: BarChart3, path: "/stats" },
  { id: "import", label: "Import/Export", icon: Download, path: "/import" },
  { id: "themes", label: "Themes", icon: Palette, path: "/themes" },
  { id: "settings", label: "Settings", icon: Settings, path: "/settings" },
];

const getMemberSince = (date) => {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

const getMana = (user) => {
  const value = user?.mana ?? user?.totalMana ?? 0;
  return `${Number(value).toLocaleString()} M`;
};

export default function AccountSidebar({ onAvatarEdit, customization }) {
  const { user, authReady } = useAuth();
  const location = useLocation();
  const tabsScrollRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const checkTabsScroll = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 10);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 10);
  }, []);
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    checkTabsScroll();
    el.addEventListener("scroll", checkTabsScroll, { passive: true });
    window.addEventListener("resize", checkTabsScroll);
    return () => {
      el.removeEventListener("scroll", checkTabsScroll);
      window.removeEventListener("resize", checkTabsScroll);
    };
  }, [checkTabsScroll, user]);
  const scrollTabs = (direction) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const amount = el.clientWidth * 0.75;
    el.scrollBy({ left: direction === "left" ? -amount : amount, behavior: "smooth" });
  };

  if (!user) return null;

  const cleanTypography = (str) => {
    if (typeof str !== "string") return "";
    return str.normalize("NFKD");
  };

  const rawDisplayName = cleanTypography(user.displayName || user.username || "User");
  // Never flash a stale cached "(Demo)" name before the server user loads.
  const namePending = !authReady && /\(Demo\)\s*$/.test(rawDisplayName);
  const displayName = namePending ? "" : rawDisplayName;
  const profileId = cleanTypography(user.profileId || user.username || "profile");
  const avatar = customization?.avatar ?? user.avatar;
  const frame = customization?.frame;
  const title = customization?.title;
  // MANA_SERVER_V2: real rank/progress from server-stored mana
  const manaInfo = manaRankOf(user.mana ?? user.totalMana ?? 0);
  const progress = manaInfo.progress;
  const [manaOpen, setManaOpen] = useState(false);
  const [hideWatching, setHideWatching] = useState(user.hideWatching === true);
  const [hideSaving, setHideSaving] = useState(false);
  useEffect(() => { setHideWatching(user.hideWatching === true); }, [user.hideWatching]);
  const toggleHideWatching = async () => {
    if (hideSaving) return;
    const next = !hideWatching;
    setHideWatching(next);
    setHideSaving(true);
    try {
      await updateMe({ hideWatching: next });
    } catch {
      setHideWatching(!next);
    } finally {
      setHideSaving(false);
    }
  };
  const roleLabel = user.role && user.role !== "user"
    ? user.role.charAt(0).toUpperCase() + user.role.slice(1)
    : "Standard Member";

  const isActive = (item) => location.pathname === item.path;

  const renderProfileIdentity = (compact = false) => (
    <div className={`flex items-center ${compact ? "gap-3" : "flex-col"}`}>
      <div className={`relative isolate shrink-0 overflow-visible ${compact ? "h-12 w-12" : "h-[104px] w-[104px]"}`}>
        <DecoratedAvatar
          avatar={avatar}
          frame={frame}
          title={title}
          sizeClassName="h-full w-full"
          fallbackText={displayName}
          className={`rounded-full border-[3px] border-[#151517] bg-[#222225] ring-1 ring-white/10 ${compact ? "" : "shadow-[0_10px_30px_rgba(0,0,0,.35)]"}`}
          showTitle={false}
        />
        <button type="button" onClick={onAvatarEdit} className="absolute -bottom-1 -right-1 z-20 flex h-7 w-7 items-center justify-center rounded-lg border-2 border-[#151517] bg-[#202125] text-white/65 shadow-lg transition-colors hover:bg-white/15 hover:text-white" title="Change avatar">
          <Pencil size={12} />
        </button>
        {(user.role === "admin" || user.role === "moderator") && (
          <span className="absolute -left-1 -top-1 z-20 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#151517] bg-cyan-500 text-black">
            {user.role === "admin" ? <Crown size={12} fill="currentColor" /> : <Shield size={12} fill="currentColor" />}
          </span>
        )}
      </div>
      <div className={compact ? "min-w-0" : "mt-4 text-center"}>
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[17px] font-extrabold tracking-[-0.03em] text-white font-sans">{namePending ? <span aria-label="Loading name" className="inline-block h-4 w-24 animate-pulse rounded bg-white/10 align-middle" /> : displayName}</h2>
          <span className="text-cyan-300">✦</span>
          <span className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-400">
            <span className="h-1 w-1 rounded-full bg-emerald-400" /> Verified
          </span>
        </div>
        <p className="mt-1 truncate text-[12px] text-white/35 font-sans">@{cleanTypography(user.username || profileId)}</p>
        {title && (
          <span className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-1 text-[10px] font-bold text-cyan-200">
            <Crown size={12} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{title.item_name || title.name || title.label || title}</span>
          </span>
        )}
      </div>
    </div>
  );

  const renderMenu = (mobile = false) => (
    <nav className={mobile ? "tz-account-nav" : "tz-account-nav mt-7"} aria-label="Account navigation">
      {!mobile && <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.22em] text-white/30">Menu</p>}
      {navItems.concat(user.role === "admin" ? [{ id: "admin", label: "Admin", icon: Shield, path: "/admin" }] : []).map((item) => {
        const Icon = item.icon;
        const active = isActive(item);
        return (
          <Link
            key={item.id}
            to={item.path}
            aria-current={active ? "page" : undefined}
            className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition-all duration-300 ${mobile ? "whitespace-nowrap" : "w-full"} ${active
              ? "bg-white text-[#111] shadow-[0_8px_20px_rgba(255,255,255,.08)]"
              : "text-white/45 hover:bg-white/[0.045] hover:text-white"
            }`}
          >
            <Icon size={17} strokeWidth={active ? 2.25 : 1.7} className="shrink-0" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div data-profile-ui="anixo-exact-v3" className="w-full">
      {manaOpen && <ManaModal mana={user.mana ?? user.totalMana ?? 0} onClose={() => setManaOpen(false)} />}
      <div className="-mt-12 mb-1.5 hidden items-center justify-end gap-2">
        <button type="button" onClick={() => scrollTabs("left")} disabled={!canScrollLeft} aria-label="Scroll account tabs left" className={`flex h-8 w-8 shrink-0 items-center justify-center border transition-all duration-200 ${canScrollLeft ? "cursor-pointer border-white/20 bg-white/[0.05] text-white hover:border-cyan-400" : "cursor-not-allowed border-white/[0.08] bg-white/[0.02] text-white/40 opacity-50"}`}><ChevronLeft size={16} /></button>
        <button type="button" onClick={() => scrollTabs("right")} disabled={!canScrollRight} aria-label="Scroll account tabs right" className={`flex h-8 w-8 shrink-0 items-center justify-center border transition-all duration-200 ${canScrollRight ? "cursor-pointer border-white/20 bg-white/[0.05] text-white hover:border-cyan-400" : "cursor-not-allowed border-white/[0.08] bg-white/[0.02] text-white/40 opacity-50"}`}><ChevronRight size={16} /></button>
      </div>
      <div ref={tabsScrollRef} className="pb-1">{renderMenu(true)}</div>
      <div className="mx-auto mt-3 w-full max-w-[1418px] rounded-[20px] border border-white/[0.08] bg-[#151517] px-5 py-6 shadow-[0_20px_60px_rgba(0,0,0,.18)]">
        {renderProfileIdentity()}
        <div className="mt-6 border-t border-white/[0.08] pt-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[13px]"><span className="flex items-center gap-2 text-white/45"><span className="text-cyan-400">ϟ</span> Total Mana</span><strong className="font-bold text-cyan-400">{getMana(user)}</strong></div>
            <div className="flex items-center justify-between text-[13px]"><span className="flex items-center gap-2 text-white/45"><span className="text-white/45">▣</span> Member Since</span><strong className="font-bold text-white/75">{getMemberSince(user.createdAt)}</strong></div>
            <div className="flex items-center justify-between text-[13px]"><span className="flex items-center gap-2 text-white/45"><span className="text-white/45">♢</span> Account Type</span><strong className="font-bold text-white/75">{roleLabel}</strong></div>
          </div>
          <div className="mt-4 border-t border-white/[0.07] pt-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-bold"><button type="button" onClick={() => setManaOpen(true)} className="text-cyan-400 hover:underline">{manaInfo.current.name}</button><span className="text-white/70">{progress.toFixed(2)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]"><div className="h-full rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,.55)] transition-all duration-700" style={{ width: `${progress}%` }} /></div>
          </div>
          <Link to={`/user/${profileId}`} className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] py-3 text-[13px] font-bold text-white/70 transition-all hover:border-white/20 hover:bg-white/[0.08] hover:text-white">View Public Profile <ExternalLink size={14} /></Link>
          <div className="mt-2 flex items-center justify-between gap-3 rounded-full border border-white/10 bg-white/[0.035] px-4 py-3">
            <span className="flex flex-col">
              <span className="text-[13px] font-bold text-white/70">Hide what I watch</span>
              <span className="text-[11px] text-white/40">{hideWatching ? "Currently not showing what I watch" : "Currently showing what I watch"}</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={hideWatching}
              aria-label="Hide what I watch"
              disabled={hideSaving}
              onClick={toggleHideWatching}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${hideWatching ? "bg-[#ff2e63]" : "bg-white/15"}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${hideWatching ? "left-[22px]" : "left-0.5"}`} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
