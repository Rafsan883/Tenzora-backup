import { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { updateSettings } from "../services/settingsService";
import { getAnilistAuthUrl, disconnectAnilist, getMe, connectProvider, disconnectProvider, connectGoogle } from "../services/authService";
import { GoogleOAuthProvider, GoogleLogin } from '@react-oauth/google';
import { CheckCircle2, Mail } from "lucide-react";
import AccountShell from "../components/account/AccountShell";
import { THEMES, applyTheme, storedTheme } from "../utils/themes";
import "./AccountC.css";

const getDefaults = (settings) => ({
  titleLanguage: settings?.titleLanguage || 'EN',
  videoLanguage: settings?.videoLanguage || 'Any',
  skipSeconds: settings?.skipSeconds || 5,
  bookmarksPerPage: settings?.bookmarksPerPage || 20,
  autoPlay: settings?.autoPlay ?? true,
  autoNext: settings?.autoNext ?? true,
  themeColor: settings?.themeColor || '#5865F2',
  theme: settings?.theme || storedTheme()
});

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

export default function Settings() {
  const { globalSettings } = useAuth();
  return <SettingsForm key={globalSettings?.updatedAt || globalSettings?._id || 'default'} />;
}

function SettingsForm() {
  const { user, globalSettings, setGlobalSettings, updateUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [anilistNotice, setAnilistNotice] = useState(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const success = params.get('success');
    const error = params.get('error');
    if (!success && !error) return;

    const labels = { anilist: 'AniList', discord: 'Discord', mal: 'MyAnimeList', google: 'Google' };
    const provider = Object.keys(labels).find((key) => success === `${key}_connected` || (error || '').startsWith(`${key}_`));
    if (success && provider) {
      setTimeout(() => setAnilistNotice({ type: 'success', message: `${labels[provider]} connected successfully.` }), 0);
      getMe()
        .then(result => {
          if (result?.success && result.user) updateUser(result.user);
        })
        .catch(() => {
          // AuthProvider refreshes the session on a full redirect; keep the
          // success state visible if this secondary refresh is unavailable.
        });
    } else {
      const message = (error || '').endsWith('_already_linked')
        ? `That ${labels[provider] || ''} account is already connected to another TenZora account.`
        : `${labels[provider] || 'Account'} connection could not be completed. Please try again.`;
      setTimeout(() => setAnilistNotice({ type: 'error', message }), 0);
    }

    navigate({ pathname: location.pathname, search: '' }, { replace: true });
  }, [location.pathname, location.search, navigate, updateUser]);

  // Redirect if not logged in
  useEffect(() => {
    if (!user) navigate("/");
  }, [user, navigate]);

  // Key forces form remount when globalSettings loads/changes — no setState in effect needed
  const settingsKey = globalSettings?.updatedAt || globalSettings?._id || 'default';

  const [formData, setFormData] = useState(() => getDefaults(globalSettings));

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [confirmProvider, setConfirmProvider] = useState(null);
  const [busyProvider, setBusyProvider] = useState(null);
  const [showGoogleConnect, setShowGoogleConnect] = useState(false);

  // Live Theme Preview & Revert on Unmount
  useEffect(() => {
    const applyColor = (color) => {
      if (color) {
        document.documentElement.style.setProperty('--discord-600', color);
        document.documentElement.style.setProperty('--discord-500', color);
        document.documentElement.style.setProperty('--discord-700', color);
        document.documentElement.style.setProperty('--discord-400', color);
        document.documentElement.style.setProperty('--discord-800', color);
        document.documentElement.style.setProperty('--discord-900', color);
      } else {
        document.documentElement.style.removeProperty('--discord-600');
        document.documentElement.style.removeProperty('--discord-500');
        document.documentElement.style.removeProperty('--discord-700');
        document.documentElement.style.removeProperty('--discord-400');
        document.documentElement.style.removeProperty('--discord-800');
        document.documentElement.style.removeProperty('--discord-900');
      }
    };
    
    applyColor(formData.themeColor);
    
    return () => {
      applyColor(globalSettings?.themeColor);
    };
  }, [formData.themeColor, globalSettings?.themeColor]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const res = await updateSettings(formData);
      if (!res.success) throw new Error(res.message || 'Settings could not be saved.');
      setGlobalSettings(res.settings);
      localStorage.setItem('cached_settings', JSON.stringify(res.settings));
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (error) {
      window.alert(error.response?.data?.message || error.message);
    } finally { setIsSaving(false); }
  };

  const connections = user?.connections || {
    google: { connected: /@gmail\.com$/i.test(user?.email || ''), email: user?.email || null },
    discord: { connected: Boolean(user?.discord?.username), username: user?.discord?.username || null },
    anilist: { connected: Boolean(user?.anilist?.username), username: user?.anilist?.username || null },
    mal: { connected: Boolean(user?.mal?.username), username: user?.mal?.username || null },
    email: { address: user?.email || null, verified: user?.emailVerified !== false, synthetic: false },
  };

  const refreshUser = async () => {
    try {
      const result = await getMe();
      if (result?.success && result.user) updateUser(result.user);
    } catch { /* keep current state */ }
  };

  const handleConnect = async (provider) => {
    setBusyProvider(provider);
    setAnilistNotice(null);
    try {
      const url = provider === 'anilist' ? await getAnilistAuthUrl() : await connectProvider(provider);
      if (url) { window.location.assign(url); return; }
      throw new Error('Connection could not be started.');
    } catch (error) {
      setAnilistNotice({ type: 'error', message: error.response?.data?.message || error.message || 'Connection could not be started. Please try again.' });
      setBusyProvider(null);
    }
  };

  const handleDisconnect = async () => {
    const provider = confirmProvider;
    if (!provider) return;
    setBusyProvider(provider);
    try {
      const res = provider === 'anilist' ? await disconnectAnilist() : await disconnectProvider(provider);
      if (res.success) {
        setAnilistNotice({ type: 'success', message: 'Disconnected. Your TenZora account, watchlist and progress stay as they are.' });
        await refreshUser();
      }
    } catch (error) {
      setAnilistNotice({ type: 'error', message: error.response?.data?.message || 'Disconnect failed. Please try again.' });
    } finally {
      setBusyProvider(null);
      setConfirmProvider(null);
    }
  };

  const handleGoogleConnect = async (credentialResponse) => {
    setBusyProvider('google');
    setAnilistNotice(null);
    try {
      const res = await connectGoogle(credentialResponse.credential);
      if (res.success) {
        setAnilistNotice({ type: 'success', message: 'Google connected successfully.' });
        setShowGoogleConnect(false);
        await refreshUser();
      }
    } catch (error) {
      setAnilistNotice({ type: 'error', message: error.response?.data?.message || 'Google connection failed. Please try again.' });
    } finally {
      setBusyProvider(null);
    }
  };

  return (
    <AccountShell>
      <div key={settingsKey} className="tz-settings animate-in fade-in slide-in-from-bottom-4 space-y-6 duration-700">
        <div className="relative overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#151517] px-7 py-7 shadow-[0_20px_60px_rgba(0,0,0,.16)] md:px-8">
          <div className="pointer-events-none absolute inset-0 opacity-30 [background-image:radial-gradient(circle_at_78%_50%,rgba(255,255,255,.25)_0_1px,transparent_1px),linear-gradient(165deg,transparent_44%,rgba(255,255,255,.22)_45%,transparent_46%,transparent_51%,rgba(255,255,255,.16)_52%,transparent_53%)] [background-size:9px_9px,100%_100%]" />
          <div className="relative min-w-0 max-w-full">
            <p className="mb-3 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50"><span className="h-2 w-2 rounded-full bg-white/70" /> Account Overview</p>
            <h1 className="max-w-full break-words text-2xl font-extrabold tracking-[-0.04em] text-white md:text-[27px]">PREFERENCES &amp; SETTINGS</h1>
            <p className="mt-1 text-[13px] text-white/45">Configure player options, display preferences, theme colors and connected services.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
            
            <div className="space-y-7 rounded-[20px] border border-white/[0.08] bg-[#151517] p-5 shadow-[0_20px_60px_rgba(0,0,0,.16)] md:p-7">
              {anilistNotice && (
                <div className={`rounded-lg border px-4 py-3 text-[12px] font-medium ${anilistNotice.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>
                  {anilistNotice.message}
                </div>
              )}

              <div className="border-b border-white/[0.08] pb-4">
                <h2 className="text-[16px] font-extrabold uppercase tracking-wide text-white">CONNECTED ACCOUNTS</h2>
                <p className="mt-1 text-[12px] text-white/40">Connect your accounts to sign in faster and sync your library. You can disconnect anytime, as long as one sign-in method stays.</p>
              </div>

              <div className="space-y-2.5 border-b border-white/[0.08] pb-7">
                {[
                  {
                    key: 'google', name: 'Google',
                    logo: <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-white text-[19px] font-black text-[#4285f4]">G</div>,
                    connected: connections.google.connected,
                    meta: connections.google.connected ? (connections.google.email || 'Connected') : 'Sign in with your Google account',
                  },
                  {
                    key: 'discord', name: 'Discord',
                    logo: <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-[#5865F2]"><img src="https://cdn.simpleicons.org/discord/ffffff" alt="" className="h-[20px] w-[20px]" loading="lazy" /></div>,
                    connected: connections.discord.connected,
                    meta: connections.discord.connected ? `Connected as ${connections.discord.username || 'Discord'}` : 'Sign in with your Discord account',
                  },
                  {
                    key: 'anilist', name: 'AniList',
                    logo: <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-[#3db4f2]/40 bg-[#0b1622]"><img src="https://anilist.co/img/icons/icon.svg" alt="" className="h-[22px] w-[22px]" loading="lazy" /></div>,
                    connected: connections.anilist.connected,
                    meta: connections.anilist.connected ? `Connected as ${connections.anilist.username || 'AniList'} · library sync on` : 'Sign in and sync your AniList library',
                  },
                  {
                    key: 'mal', name: 'MyAnimeList',
                    logo: <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-[#2e51a2] text-[11px] font-black text-white">MAL</div>,
                    connected: connections.mal.connected,
                    meta: connections.mal.connected ? `Connected as ${connections.mal.username || 'MyAnimeList'}` : 'Sign in and sync with MyAnimeList',
                  },
                ].map((row) => (
                  <div key={row.key} className="flex items-center gap-3.5 rounded-[14px] border border-white/[0.07] bg-white/[0.02] px-3 py-3.5 sm:px-3.5">
                    {row.logo}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-white">
                        {row.name}
                        <span className={`rounded-full border px-2 py-[2px] text-[10px] font-bold ${row.connected ? 'border-emerald-400/35 bg-emerald-400/[0.14] text-emerald-300' : 'border-white/[0.12] bg-white/[0.06] text-white/45'}`}>
                          {row.connected ? 'Connected' : 'Not connected'}
                        </span>
                      </div>
                      <p className="mt-0.5 break-words text-[12px] text-white/45">{row.meta}</p>
                      {row.key === 'google' && showGoogleConnect && !row.connected && (
                        <div className="mt-2.5 max-w-[280px]">
                          <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID || "missing_client_id"}>
                            <GoogleLogin
                              onSuccess={handleGoogleConnect}
                              onError={() => setAnilistNotice({ type: 'error', message: 'Google connection was unsuccessful.' })}
                              theme="filled_black"
                              shape="rectangular"
                              width="100%"
                              text="continue_with"
                            />
                          </GoogleOAuthProvider>
                        </div>
                      )}
                    </div>
                    {row.connected ? (
                      <button
                        type="button"
                        disabled={busyProvider === row.key}
                        onClick={() => setConfirmProvider(row.key)}
                        className="shrink-0 rounded-full border border-[#ff2e63]/40 bg-transparent px-3.5 py-2 text-[12.5px] font-semibold text-[#ff6b8a] transition-colors hover:bg-[#ff2e63]/10 disabled:opacity-50 sm:px-4"
                      >
                        Disconnect
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyProvider === row.key}
                        onClick={() => (row.key === 'google' ? setShowGoogleConnect((v) => !v) : handleConnect(row.key))}
                        className="shrink-0 rounded-full border border-white/[0.16] bg-white px-3.5 py-2 text-[12.5px] font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-50 sm:px-4"
                      >
                        {busyProvider === row.key ? 'Please wait…' : 'Connect'}
                      </button>
                    )}
                  </div>
                ))}

                <div className="flex items-center gap-3.5 rounded-[14px] border border-white/[0.07] bg-white/[0.02] px-3 py-3.5 sm:px-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-[#ff2e63]/15 text-[#ff2e63]">
                    <Mail size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-white">
                      Email
                      <span className={`rounded-full border px-2 py-[2px] text-[10px] font-bold ${connections.email.verified ? 'border-emerald-400/35 bg-emerald-400/[0.14] text-emerald-300' : 'border-white/[0.12] bg-white/[0.06] text-white/45'}`}>
                        {connections.email.verified ? 'Verified' : 'Not verified'}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-[12px] text-white/45">
                      {connections.email.address ? `${connections.email.address} · password + magic link` : 'No email on this account yet — add one to use password + magic link sign-in'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/profile')}
                    className="shrink-0 rounded-full border border-white/[0.16] bg-white px-3.5 py-2 text-[12.5px] font-semibold text-black transition-colors hover:bg-white/90 sm:px-4"
                  >
                    Change
                  </button>
                </div>

                <p className="pt-1 text-[11.5px] leading-relaxed text-white/35">Disconnecting never deletes your TenZora account, watchlist or progress.</p>
              </div>

              <div className="border-b border-white/[0.08] pb-4 pt-1">
                <h2 className="text-[16px] font-extrabold uppercase tracking-wide text-white">THEME</h2>
                <p className="mt-1 text-[12px] text-white/40">Pick a theme. It applies across the whole site and is saved to your account when you save changes.</p>
              </div>

              <div className="grid grid-cols-2 gap-3 border-b border-white/[0.08] pb-7 min-[480px]:grid-cols-3 lg:grid-cols-4">
                {THEMES.map((theme) => {
                  const selected = formData.theme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => { setFormData({ ...formData, theme: theme.id }); applyTheme(theme.id); }}
                      className={`overflow-hidden rounded-[14px] border bg-white/[0.02] text-left transition-all ${selected ? 'border-[#ff2e63] shadow-[0_0_0_1px_#ff2e63]' : 'border-white/10 hover:border-white/25'}`}
                    >
                      <span className="flex h-16 flex-col gap-1.5 p-2.5" style={{ background: theme.bg }}>
                        <span className="h-2 w-[70%] rounded" style={{ background: theme.surface }} />
                        <span className="h-2 w-[45%] rounded" style={{ background: theme.surface }} />
                        <span className="mt-auto h-4 w-4 rounded-full" style={{ background: theme.accent }} />
                      </span>
                      <span className="flex items-center justify-between px-3 py-2.5 text-[12.5px] font-semibold text-white">
                        {theme.name}
                        {selected && <CheckCircle2 size={14} className="text-[#ff2e63]" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="border-b border-white/[0.08] pb-4 pt-1">
                <h2 className="text-[16px] font-extrabold uppercase tracking-wide text-white">DISPLAY &amp; PLAYBACK</h2>
                <p className="mt-1 text-[12px] text-white/40">Choose how your catalog and episodes behave across devices.</p>
              </div>

              {/* 2. Title Language - Refined Mobile Layout */}
              <div className="flex min-w-0 max-w-full flex-col flex-wrap justify-between gap-4 rounded-2xl border border-white/[0.07] bg-black/10 p-5 md:flex-row md:items-center">
                <div className="min-w-0 text-left">
                  <h3 className="text-[14px] font-bold text-white">Title Language</h3>
                  <p className="text-[11px] text-white/30">Anime name display preference.</p>
                </div>
                 <div className="flex w-full min-w-0 max-w-full rounded-xl border border-white/10 bg-black/30 p-1 md:w-auto md:shrink-0">
                  {['EN', 'JP'].map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setFormData({...formData, titleLanguage: lang})}
                       className={`min-w-0 flex-1 truncate rounded-lg px-4 py-2 text-[11px] font-bold transition-all sm:px-6 md:flex-none ${formData.titleLanguage === lang ? 'bg-white text-[#111] shadow-lg' : 'text-white/40 hover:text-white'}`}
                    >
                      {lang === 'EN' ? 'English' : 'Japanese'}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Player Options - Simplified List */}
              <div className="space-y-6 rounded-2xl border border-white/[0.07] bg-black/10 p-5 pt-5">
                <div className="flex items-center justify-between group">
                  <span className="text-[13px] font-medium text-white/60 group-hover:text-white transition-colors">Auto-play next episode</span>
                     <div
                    onClick={() => setFormData({...formData, autoNext: !formData.autoNext})}
                       className={`relative h-5 w-10 cursor-pointer rounded-full transition-all duration-300 ${formData.autoNext ? 'bg-white' : 'bg-white/10'}`}
                  >
                     <div className={`absolute top-1 h-3 w-3 rounded-full transition-all duration-300 ${formData.autoNext ? 'left-6 bg-[#111]' : 'left-1 bg-white/60'}`} />
                  </div>
                </div>

                <div className="flex items-center justify-between group">
                  <span className="text-[13px] font-medium text-white/60 group-hover:text-white transition-colors">Auto-start video</span>
                  <div 
                    onClick={() => setFormData({...formData, autoPlay: !formData.autoPlay})}
                       className={`relative h-5 w-10 cursor-pointer rounded-full transition-all duration-300 ${formData.autoPlay ? 'bg-white' : 'bg-white/10'}`}
                  >
                     <div className={`absolute top-1 h-3 w-3 rounded-full transition-all duration-300 ${formData.autoPlay ? 'left-6 bg-[#111]' : 'left-1 bg-white/60'}`} />
                  </div>
                </div>

                 <div className="flex flex-col gap-4 border-t border-white/[0.08] pt-5">
                  <span className="text-[13px] font-medium text-white/60">Theme Color</span>
                  <div className="grid grid-cols-8 gap-x-3 gap-y-5 px-1 py-2 mt-1">
                    {THEME_COLORS.map((theme) => {
                      const isActive = formData.themeColor.toUpperCase() === theme.color.toUpperCase();
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          title={theme.label}
                          onClick={() => setFormData({...formData, themeColor: theme.color})}
                           className={`relative flex h-8 w-8 items-center justify-center justify-self-center rounded-full transition-all duration-300
                            ${isActive ? 'z-10 scale-110 ring-2 ring-white ring-offset-1 ring-offset-[#151517]' : 'opacity-70 hover:scale-105 hover:opacity-100'}
                          `}
                          style={{ backgroundColor: theme.color }}
                        >
                          <div className="absolute inset-0 rounded-full bg-white/10 mix-blend-overlay"></div>
                          {isActive && <CheckCircle2 size={14} className="text-white drop-shadow-md relative z-10" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

            </div>

            {/* Submit Button */}
            <div className="rounded-[16px] border border-white/[0.08] bg-[#151517] p-3 shadow-[0_20px_60px_rgba(0,0,0,.12)]">
              <button 
                type="submit"
                disabled={isSaving}
                 className="flex w-full items-center justify-center gap-2 rounded-full bg-white py-2.5 text-[13px] font-semibold text-[#111] transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-50"
              >
                {isSaving ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : saveSuccess ? (
                  <>
                    <CheckCircle2 size={18} />
                    <span>Settings Saved Successfully</span>
                  </>
                ) : (
                  <span>Save Changes</span>
                )}
              </button>
            </div>

        </form>
      </div>

      {/* Simple Confirmation Modal */}
      {confirmProvider && (
        <div className="tz-settings fixed inset-0 z-[999] flex items-center justify-center px-4">
          <div 
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity"
            onClick={() => setConfirmProvider(null)}
          />
          <div className="relative bg-[#111] border border-white/15 rounded-2xl p-6 max-w-[320px] w-full shadow-2xl">
            <h3 className="text-[16px] font-bold text-white mb-2">Disconnect {{ anilist: 'AniList', discord: 'Discord', mal: 'MyAnimeList', google: 'Google' }[confirmProvider]}?</h3>
            <p className="text-white/40 text-[12px] mb-6 leading-relaxed">
              You will no longer be able to sign in with this account. Your TenZora account, watchlist and progress stay as they are.
            </p>
            <div className="flex gap-3">
              <button 
                type="button"
                onClick={() => setConfirmProvider(null)}
                className="flex-1 py-2.5 rounded-lg bg-white/5 text-white/50 text-[11px] font-bold hover:bg-white/10 transition-all"
              >
                Cancel
              </button>
              <button 
                type="button"
                onClick={handleDisconnect}
                className="flex-1 py-2.5 rounded-lg bg-discord-600/90 text-white text-[11px] font-bold hover:bg-discord-600 transition-all"
              >
                Disconnect
              </button>
            </div>
          </div>
        </div>
      )}
    </AccountShell>
  );
}
