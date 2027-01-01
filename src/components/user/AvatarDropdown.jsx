import { useState, useRef, useEffect } from "react";
import { useAuth } from "../../hooks/useAuth";
import { Link } from "react-router-dom";
import { User, Clock, Heart, Settings as SettingsIcon, LogOut, Eye, Shield, Crown, MessageSquare, Users, Flame, Globe } from "lucide-react";
import DecoratedAvatar from "./DecoratedAvatar";
import { getCurrentProfileAppearance } from "../../utils/profileCustomization";

export default function AvatarDropdown() {
  const { user, authReady, logoutAuth } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (!user) return null;
  const appearance = getCurrentProfileAppearance(user);

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center justify-center w-[34px] h-[34px] rounded-full bg-[#1a1a1a] text-white font-bold tracking-wider text-sm overflow-visible border-[1.5px] border-white/20 hover:border-white/60 transition-all ml-1 cursor-pointer"
      >
        <DecoratedAvatar {...appearance} size="sm" fallbackText={user.username} alt="Avatar" showTitle={false} />
      </button>

      {isOpen && (
        <div
          className="tz-acct-menu absolute top-[46px] right-0 w-[232px] max-w-[calc(100vw-24px)] z-[200] animate-in fade-in slide-in-from-top-2 duration-200 overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c0f]/95 shadow-[0_24px_60px_rgba(0,0,0,.65),0_10px_34px_rgba(88,101,242,.12)] backdrop-blur-xl"
        >
          <div className="flex items-center gap-3 border-b border-white/[0.08] bg-white/[0.03] px-3.5 py-3">
            <div className="shrink-0 overflow-visible"><DecoratedAvatar {...appearance} size="sm" fallbackText={user.username} alt="Avatar" showTitle={false} /></div>
            <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold tracking-[-0.01em] text-white">{(!authReady && /\(Demo\)\s*$/.test(user.displayName || '')) ? <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-white/10 align-middle" aria-label="Loading name" /> : (user.displayName || user.username)}</p>
            {appearance.title && <p className="mt-1 max-w-full truncate text-[10px] font-medium text-cyan-200">{appearance.title.item_name || appearance.title.name || appearance.title}</p>}
            {user.role === 'admin' ? (
              <p className="text-[10px] text-purple-400 font-semibold flex items-center gap-1 uppercase tracking-widest mt-1">
                <Crown size={12} /> Admin
              </p>
            ) : user.role === 'moderator' ? (
              <p className="text-[10px] text-discord-500 font-bold flex items-center gap-1 uppercase tracking-widest mt-1">
                <Shield size={12} /> Moderator
              </p>
            ) : (
              <p className="text-[10px] text-white/40 uppercase tracking-widest mt-1">Verified User</p>
            )}
            </div>
          </div>

          <div className="p-1.5">
            <Link
              to="/profile"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/5 transition-all text-[12.5px] font-normal"
            >
              <User size={15} className="shrink-0 opacity-70" />
              <span>Profile</span>
            </Link>
            <Link
              to="/watching"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/5 transition-all text-[12.5px] font-normal"
            >
              <Clock size={15} className="shrink-0 opacity-70" />
              <span>Continue Watching</span>
            </Link>
            <Link
              to="/watchlist"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.04] transition-colors duration-150 text-[12.5px] font-normal"
            >
              <Heart size={15} className="shrink-0 opacity-70" />
              <span>Bookmarks</span>
            </Link>
            
            <div className="h-[1px] bg-white/[0.05] my-1 mx-1" />
            
            <Link
              to="/community"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.04] transition-colors duration-150 text-[12.5px] font-normal"
            >
              <MessageSquare size={15} className="shrink-0 opacity-70" />
              <span>Community</span>
            </Link>
            <Link
              to="/watch2gether"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.04] transition-colors duration-150 text-[12.5px] font-normal"
            >
              <Users size={15} className="shrink-0 opacity-70" />
              <span>Watch Together</span>
            </Link>
            {import.meta.env.VITE_ENABLE_NSFW === 'true' && (
            <Link
              to="/nsfw"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-[#ff2e63] hover:bg-white/[0.06] transition-colors duration-150 text-[12.5px] font-normal"
            >
              <Flame size={15} className="shrink-0 opacity-70" />
              <span>Hentai (18+)</span>
            </Link>
            )}
            
            <div className="h-[1px] bg-white/[0.05] my-1 mx-1" />
            <Link
              to="/settings"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-2.5 py-[7px] rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.04] transition-colors duration-150 text-[12.5px] font-normal"
            >
              <SettingsIcon size={15} className="shrink-0 opacity-70" />
              <span>Settings</span>
            </Link>
          </div>

          <div className="border-t border-white/[0.08] p-1.5">
            <button
              onClick={() => {
                logoutAuth();
                setIsOpen(false);
              }}
              className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-[12.5px] font-medium text-[#ff8fab] transition-colors duration-150 hover:bg-white/[0.06] hover:text-white"
            >
              <LogOut size={15} className="shrink-0 opacity-80" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
