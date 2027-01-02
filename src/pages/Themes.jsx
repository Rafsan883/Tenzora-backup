import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Palette } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { updateSettings } from "../services/settingsService";
import AccountShell from "../components/account/AccountShell";
import { THEMES, applyTheme, storedTheme } from "../utils/themes";
import "./AccountC.css";

const THEME_COLORS = [
  { id: 'default', color: '#5865F2', label: 'Blurple' },
  { id: 'crimson', color: '#dc2626', label: 'Crimson' },
  { id: 'rose', color: '#e11d48', label: 'Deep Rose' },
  { id: 'magenta', color: '#c026d3', label: 'Magenta' },
  { id: 'violet', color: '#7c3aed', label: 'Violet' },
  { id: 'indigo', color: '#4f46e5', label: 'Indigo' },
  { id: 'blue', color: '#2563eb', label: 'Royal Blue' },
  { id: 'azure', color: '#0284c7', label: 'Azure' },
  { id: 'cyan', color: '#0891b2', label: 'Cyan' },
  { id: 'teal', color: '#0d9488', label: 'Teal' },
  { id: 'emerald', color: '#059669', label: 'Emerald' },
  { id: 'green', color: '#16a34a', label: 'Forest' },
  { id: 'lime', color: '#65a30d', label: 'Lime' },
  { id: 'gold', color: '#d97706', label: 'Gold' },
  { id: 'orange', color: '#ea580c', label: 'Burnt Orange' },
  { id: 'rust', color: '#b91c1c', label: 'Rust' },
];

export default function Themes() {
  const { user, globalSettings, setGlobalSettings } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => globalSettings?.theme || storedTheme());
  const [themeColor, setThemeColor] = useState(() => globalSettings?.themeColor || '#5865F2');
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (!user) navigate("/"); }, [user, navigate]);
  useEffect(() => {
    if (globalSettings?.theme) setTheme(globalSettings.theme);
    if (globalSettings?.themeColor) setThemeColor(globalSettings.themeColor);
  }, [globalSettings?.theme, globalSettings?.themeColor]);

  const save = async (nextTheme, nextColor) => {
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        titleLanguage: globalSettings?.titleLanguage || 'EN',
        videoLanguage: globalSettings?.videoLanguage || 'Any',
        skipSeconds: globalSettings?.skipSeconds || 5,
        bookmarksPerPage: globalSettings?.bookmarksPerPage || 20,
        autoPlay: globalSettings?.autoPlay ?? true,
        autoNext: globalSettings?.autoNext ?? true,
        theme: nextTheme,
        themeColor: nextColor,
      };
      const res = await updateSettings(payload);
      if (!res.success) throw new Error(res.message || 'Theme could not be saved.');
      setGlobalSettings(res.settings);
      try { localStorage.setItem('cached_settings', JSON.stringify(res.settings)); } catch { /* ignore */ }
      setNotice({ type: 'success', message: 'Theme saved to your account.' });
    } catch (error) {
      setNotice({ type: 'error', message: error.response?.data?.message || error.message || 'Theme could not be saved.' });
    } finally { setSaving(false); }
  };

  const pickTheme = (id) => { setTheme(id); applyTheme(id); save(id, themeColor); };
  const pickColor = (color) => {
    setThemeColor(color);
    document.documentElement.style.setProperty('--discord-600', color);
    document.documentElement.style.setProperty('--discord-500', color);
    save(theme, color);
  };

  return (
    <AccountShell>
      <div className="tz-settings animate-in fade-in slide-in-from-bottom-4 space-y-6 duration-700">
        <div className="relative overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#151517] px-7 py-7 shadow-[0_20px_60px_rgba(0,0,0,.16)] md:px-8">
          <div className="relative min-w-0 max-w-full">
            <p className="mb-3 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50"><Palette size={13} /> Appearance</p>
            <h1 className="max-w-full break-words text-2xl font-extrabold tracking-[-0.04em] text-white md:text-[27px]">THEMES</h1>
            <p className="mt-1 text-[13px] text-white/45">Pick a theme. It applies across the whole site and saves to your account automatically.</p>
          </div>
        </div>

        <div className="space-y-7 rounded-[20px] border border-white/[0.08] bg-[#151517] p-5 shadow-[0_20px_60px_rgba(0,0,0,.16)] md:p-7">
          {notice && (
            <div role={notice.type === 'success' ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-[12px] font-medium ${notice.type === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>
              {notice.message}{saving ? ' Saving…' : ''}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 lg:grid-cols-4">
            {THEMES.map((t) => {
              const selected = theme === t.id;
              return (
                <button key={t.id} type="button" aria-pressed={selected} aria-label={`${t.name} theme${selected ? ' (selected)' : ''}`} onClick={() => pickTheme(t.id)}
                  className={`tz-theme-card overflow-hidden rounded-[14px] border bg-white/[0.02] text-left transition-all ${selected ? 'border-[#ff2e63] shadow-[0_0_0_1px_#ff2e63]' : 'border-white/10 hover:border-white/25'}`}>
                  <span className="flex h-16 flex-col gap-1.5 p-2.5" style={{ background: t.bg }}>
                    <span className="h-2 w-[70%] rounded" style={{ background: t.surface }} />
                    <span className="h-2 w-[45%] rounded" style={{ background: t.surface }} />
                    <span className="mt-auto h-4 w-4 rounded-full" style={{ background: t.accent }} />
                  </span>
                  <span className="flex items-center justify-between gap-2 px-3 py-2.5 text-[12.5px] font-semibold text-white">
                    <span className="min-w-0 truncate">{t.name}</span>
                    {selected && (
                      <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#ff2e63] px-2 py-0.5 text-[10px] font-bold text-white">
                        <CheckCircle2 size={12} /> Selected
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="border-t border-white/[0.08] pt-6">
            <h2 className="text-[16px] font-extrabold uppercase tracking-wide text-white">Accent color</h2>
            <p className="mt-1 text-[12px] text-white/40">Buttons and highlights use this color.</p>
            <div className="mt-4 grid grid-cols-4 gap-x-2 gap-y-4 px-1 py-2 sm:grid-cols-8">
              {THEME_COLORS.map((c) => {
                const isActive = themeColor.toUpperCase() === c.color.toUpperCase();
                return (
                  <button key={c.id} type="button" title={c.label} aria-pressed={isActive}
                    aria-label={`Accent color ${c.label}${isActive ? ' (selected)' : ''}`} onClick={() => pickColor(c.color)}
                    className="tz-accent-swatch flex flex-col items-center gap-1.5 justify-self-center rounded-xl px-1 py-1.5 transition-all duration-300">
                    <span className={`relative flex h-8 w-8 items-center justify-center rounded-full transition-all duration-300 ${isActive ? 'z-10 scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#151517]' : 'opacity-70 hover:scale-105 hover:opacity-100'}`}
                      style={{ backgroundColor: c.color }}>
                      {isActive && (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/45">
                          <CheckCircle2 size={13} className="text-white" />
                        </span>
                      )}
                    </span>
                    <span className={`max-w-full truncate text-center text-[10px] leading-tight ${isActive ? 'font-bold text-white' : 'text-white/45'}`}>
                      {c.label}{isActive ? ' ✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </AccountShell>
  );
}
