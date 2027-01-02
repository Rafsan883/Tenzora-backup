import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Search, Crown, Loader2, User, ChevronLeft, ChevronRight, Upload, Link2, Sparkles } from 'lucide-react';
import { fetchCatalogBanners, searchCatalogBanners } from '../../utils/profileBanner';
import AVATAR_DATA from '../../data/avatarSections.json';

const LEGACY_CATEGORY_RULES = [
  { test: (url) => /^\/avatars\/bleach\/img_\d+\.jpg$/i.test(url), category: 'Bleach' },
  { test: (url) => /seed=(Natsu|Lucy|Erza)\b/i.test(url), category: 'FairyTail' },
  { test: (url) => /seed=(Inu1|Kagome)\b/i.test(url), category: 'Inuyasha' },
  { test: (url) => /seed=(Gojo|Itadori|Megumi)\b/i.test(url), category: 'JujutsuKaisen' },
  { test: (url) => /seed=(Naruto1|Sasuke|Kakashi)\b/i.test(url), category: 'Naruto' },
  { test: (url) => /seed=(Luffy|Zoro|Nami)\b/i.test(url), category: 'OnePiece' },
  { test: (url) => /seed=(Saitama|Genos)\b/i.test(url), category: 'OnePunchMan' },
  { test: (url) => /seed=(Pika|Ash)\b/i.test(url), category: 'Pokemon' },
  { test: (url) => /seed=(Moon1|Mars)\b/i.test(url), category: 'SailorMoon' },
  { test: (url) => /seed=(Kaneki|Touka)\b/i.test(url), category: 'TokyoGhoul' },
];

const findCategoryForAvatar = (avatarUrl) => {
  const categories = Object.keys(AVATAR_DATA);
  if (!avatarUrl) return categories[0];
  const match = Object.entries(AVATAR_DATA).find(([, list]) =>
    list.some((item) => item.url === avatarUrl)
  );
  if (match) return match[0];
  const legacy = LEGACY_CATEGORY_RULES.find((rule) => rule.test(avatarUrl));
  return legacy ? legacy.category : categories[0];
};

const ALL_AVATARS = Object.entries(AVATAR_DATA).flatMap(([category, list]) =>
  list.map((item) => ({ ...item, category }))
);

export default function AvatarModal({ isOpen, onClose, onSave, currentAvatar = '', currentFrame = null, currentTitle = null, currentBanner = null, ownBanners = [], ownBannersLoading = false, decorations = [], titles = [], isLoading = false, catalogError = null }) {
  const [activeTab, setActiveTab] = useState('avatars');
  const [activeCategory, setActiveCategory] = useState(() => findCategoryForAvatar(currentAvatar));
  const [selectedAvatar, setSelectedAvatar] = useState(currentAvatar);
  const [selectedDecoration, setSelectedDecoration] = useState(currentFrame);
  const [selectedTitle, setSelectedTitle] = useState(currentTitle);
  // Banner: null = automatic (first saved/watched title).
  const [selectedBanner, setSelectedBanner] = useState(currentBanner);
  const [bannerSource, setBannerSource] = useState('yours');
  const [catalogBanners, setCatalogBanners] = useState([]);
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [bannerSearch, setBannerSearch] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [bannerError, setBannerError] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [avatarError, setAvatarError] = useState('');
  // UI-only filter state (search + catalog category chips).
  const [query, setQuery] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('');
  const wasOpenRef = useRef(isOpen);
  const chipsRef = useRef(null);
  const [chipScroll, setChipScroll] = useState({ left: false, right: false });
  const updateChipScroll = () => {
    const el = chipsRef.current;
    if (!el) return;
    setChipScroll({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    });
  };
  const scrollChips = (dir) => {
    const el = chipsRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(180, el.clientWidth * 0.7), behavior: 'smooth' });
  };
  useEffect(() => {
    if (!isOpen) return undefined;
    const raf = requestAnimationFrame(updateChipScroll);
    window.addEventListener('resize', updateChipScroll);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', updateChipScroll); };
  }, [isOpen, activeTab]);

  // Sync draft state only when the modal transitions from closed to open so
  // background re-renders (e.g. notification polling creating new frame/title
  // object references) do not reset the active category or unsaved selection.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setSelectedAvatar(currentAvatar);
      setSelectedDecoration(currentFrame);
      setSelectedTitle(currentTitle);
      setSelectedBanner(currentBanner);
      setBannerSource('yours');
      setBannerSearch('');
      setBannerUrl('');
      setBannerError('');
      setAvatarUrl('');
      setAvatarError('');
      setActiveCategory(findCategoryForAvatar(currentAvatar));
      setQuery('');
      setCatalogCategory('');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentAvatar, currentFrame, currentTitle, currentBanner]);

  // Lock body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'banner' || bannerSource !== 'catalog' || catalogBanners.length) return;
    let active = true;
    setCatalogLoading(true);
    fetchCatalogBanners(1)
      .then((list) => { if (active) { setCatalogBanners(list); setCatalogPage(1); } })
      .catch(() => { if (active) setBannerError('Could not load catalog banners. Check your connection and retry.'); })
      .finally(() => { if (active) setCatalogLoading(false); });
    return () => { active = false; };
  }, [isOpen, activeTab, bannerSource, catalogBanners.length]);

  const loadMoreCatalog = async () => {
    setCatalogLoading(true);
    try {
      const next = await fetchCatalogBanners(catalogPage + 1);
      setCatalogBanners((prev) => {
        const seen = new Set(prev.map((b) => b.animeId));
        return [...prev, ...next.filter((b) => !seen.has(b.animeId))];
      });
      setCatalogPage((p) => p + 1);
    } catch {
      setBannerError('Could not load more banners.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const runBannerSearch = async () => {
    const q = bannerSearch.trim();
    if (!q) return;
    setCatalogLoading(true);
    setBannerError('');
    try {
      setCatalogBanners(await searchCatalogBanners(q));
      setCatalogPage(1);
    } catch {
      setBannerError('Banner search failed. Try again.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const applyBannerUrl = () => {
    const url = bannerUrl.trim();
    if (!/^https:\/\/[^\s"'<>]+$/i.test(url) || url.length > 500) {
      setBannerError('Paste a direct https image link.');
      return;
    }
    setBannerError('');
    setSelectedBanner({ animeId: '', title: 'Custom banner', image: url });
  };

  const applyBannerUpload = (file) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setBannerError('Choose a JPG, PNG or WebP image.');
      return;
    }
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      // Resize to a wide banner and compress so the account record stays small.
      const width = 1280;
      const height = Math.max(1, Math.round((img.height / img.width) * width));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.min(height, 720);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (dataUrl.length > 340000) {
        setBannerError('That image is too detailed to store. Try a smaller one.');
        return;
      }
      setBannerError('');
      setSelectedBanner({ animeId: '', title: 'Uploaded banner', image: dataUrl });
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); setBannerError('Could not read that image.'); };
    img.src = objectUrl;
  };

  const applyAvatarUrl = () => {
    const url = avatarUrl.trim();
    if (!/^https:\/\/[^\s"'<>]+$/i.test(url) || url.length > 500) {
      setAvatarError('Paste a direct https image link.');
      return;
    }
    setAvatarError('');
    setSelectedAvatar(url);
  };

  const applyAvatarUpload = (file) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setAvatarError('Choose a JPG, PNG or WebP image.');
      return;
    }
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      // Center-crop to a square and compress so the account record (and
      // comment avatar snapshots) stay small.
      const size = 256;
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (dataUrl.length > 120000) {
        setAvatarError('That image is too detailed to store. Try a smaller one.');
        return;
      }
      setAvatarError('');
      setSelectedAvatar(dataUrl);
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); setAvatarError('Could not read that image.'); };
    img.src = objectUrl;
  };

  const catalogItems = activeTab === 'frames' ? decorations : titles;
  const catalogCategories = useMemo(
    () => [...new Set(catalogItems.map((item) => item.category).filter(Boolean))].sort(),
    [catalogItems]
  );
  const visibleCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalogItems.filter((item) =>
      (q || !catalogCategory || item.category === catalogCategory) &&
      (!q || `${item.item_name} ${item.category}`.toLowerCase().includes(q))
    );
  }, [catalogItems, catalogCategory, query]);
  const visibleAvatars = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = (q || activeCategory === 'All')
      ? ALL_AVATARS
      : (AVATAR_DATA[activeCategory] || []).map((item) => ({ ...item, category: activeCategory }));
    return q
      ? pool.filter((item) => `${item.name || ''} ${item.category}`.toLowerCase().includes(q))
      : pool;
  }, [activeCategory, query]);

  if (!isOpen) return null;

  const categories = Object.keys(AVATAR_DATA);
  const switchTab = (tab) => { setActiveTab(tab); setQuery(''); setCatalogCategory(''); };
  const bannerOptions = bannerSource === 'yours' ? ownBanners : catalogBanners;
  // Search works the same on every banner source: "Your titles" filters
  // locally as you type (same box as Popular & trending), and the top
  // customization search filters whichever banner list is showing.
  const bannerTerms = [query, bannerSource === 'yours' ? bannerSearch : '']
    .map((value) => value.trim().toLowerCase()).filter(Boolean);
  const visibleBannerOptions = bannerTerms.length
    ? bannerOptions.filter((option) =>
        bannerTerms.every((term) => (option.title || '').toLowerCase().includes(term)))
    : bannerOptions;
  const resultCount = activeTab === 'avatars' ? visibleAvatars.length : activeTab === 'banner' ? visibleBannerOptions.length : visibleCatalog.length;
  const selectedLabel = activeTab === 'avatars'
    ? (ALL_AVATARS.find((item) => item.url === selectedAvatar)?.name || (selectedAvatar?.startsWith('data:') ? 'Your uploaded avatar' : selectedAvatar ? 'Custom avatar' : 'Current avatar'))
    : activeTab === 'frames'
      ? (selectedDecoration ? selectedDecoration.item_name : 'No frame selected')
      : activeTab === 'banner'
        ? (selectedBanner ? selectedBanner.title || 'Custom banner' : 'Automatic')
        : (selectedTitle ? selectedTitle.item_name : 'No title selected');

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-3 md:p-6">
      <div className="tz-cust-backdrop" onClick={onClose} />

      <div role="dialog" aria-modal="true" aria-labelledby="avatar-customization-title" className="tz-cust animate-in fade-in zoom-in duration-300">
        <div className="tz-cust-head">
          <div>
            <h2 id="avatar-customization-title">Profile Customization</h2>
            <p>Pick an avatar, frame, title and banner — then save.</p>
          </div>
          <button type="button" aria-label="Close customization" onClick={onClose} className="tz-cust-close">
            <X size={16} />
          </button>
        </div>

        <div className="tz-cust-tools">
          <div className="tz-cust-tabs" aria-label="Customization collections">
            {[
              { id: 'avatars', label: 'Avatars', count: ALL_AVATARS.length },
              { id: 'frames', label: 'Frames', count: decorations.length },
              { id: 'titles', label: 'Titles', count: titles.length },
              { id: 'banner', label: 'Banner', count: 0 },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={activeTab === tab.id}
                onClick={() => switchTab(tab.id)}
                className={activeTab === tab.id ? 'on' : ''}
              >
                {tab.label}{tab.count ? <small>{tab.count}</small> : null}
              </button>
            ))}
          </div>
          <div className="tz-cust-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label={`Search ${activeTab}`}
              placeholder={`Search ${activeTab}…`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        {activeTab === 'banner' ? (
          <div className="tz-banner-tools">
            <div className="tz-banner-sources" aria-label="Banner sources">
              {[
                { id: 'yours', label: 'Your titles' },
                { id: 'catalog', label: 'Popular & trending' },
                { id: 'custom', label: 'Upload / URL' },
              ].map((src) => (
                <button key={src.id} type="button" aria-pressed={bannerSource === src.id}
                  className={bannerSource === src.id ? 'on' : ''}
                  onClick={() => { setBannerSource(src.id); setBannerError(''); setBannerSearch(''); setQuery(''); }}>
                  {src.label}
                </button>
              ))}
            </div>
            <button type="button" aria-pressed={selectedBanner === null}
              className={`tz-banner-auto${selectedBanner === null ? ' on' : ''}`}
              onClick={() => setSelectedBanner(null)}>
              <Sparkles size={14} aria-hidden="true" /> Choose automatically
            </button>
            {bannerSource !== 'custom' && (
              <div className="tz-banner-search">
                <Search size={15} aria-hidden="true" />
                <input type="search" aria-label="Search banners"
                  placeholder={bannerSource === 'yours' ? 'Search your saved or watched titles…' : 'Search any anime banner…'}
                  value={bannerSearch} onChange={(e) => setBannerSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && bannerSource === 'catalog') runBannerSearch(); }} />
                {bannerSource === 'catalog'
                  ? <button type="button" onClick={runBannerSearch}>Search</button>
                  : bannerSearch && <button type="button" onClick={() => setBannerSearch('')}>Clear</button>}
              </div>
            )}
            {bannerSource === 'custom' && (
              <div className="tz-banner-custom">
                <label className="tz-banner-upload">
                  <Upload size={15} aria-hidden="true" /> Upload image
                  <input type="file" accept="image/jpeg,image/png,image/webp" hidden
                    onChange={(e) => applyBannerUpload(e.target.files?.[0])} />
                </label>
                <div className="tz-banner-search">
                  <Link2 size={15} aria-hidden="true" />
                  <input type="url" aria-label="Banner image URL" placeholder="Paste https image link…"
                    value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') applyBannerUrl(); }} />
                  <button type="button" onClick={applyBannerUrl}>Use</button>
                </div>
              </div>
            )}
            {bannerError && <p className="tz-banner-error" role="alert">{bannerError}</p>}
            <p className="tz-banner-hint">Everyone sees this banner on your profile. Pick from your saved or watched titles, the whole catalog, or your own image.</p>
          </div>
        ) : (
        <>
        {activeTab === 'avatars' && (
          <div className="tz-banner-tools">
            <div className="tz-banner-custom">
              <label className="tz-banner-upload">
                <Upload size={15} aria-hidden="true" /> Upload image
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden
                  onChange={(e) => applyAvatarUpload(e.target.files?.[0])} />
              </label>
              <div className="tz-banner-search">
                <Link2 size={15} aria-hidden="true" />
                <input type="url" aria-label="Avatar image URL" placeholder="Paste https image link…"
                  value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') applyAvatarUrl(); }} />
                <button type="button" onClick={applyAvatarUrl}>Use</button>
              </div>
            </div>
            {avatarError && <p className="tz-banner-error" role="alert">{avatarError}</p>}
          </div>
        )}
        <div className="tz-cust-chiprow">
          <button type="button" aria-label="Scroll categories left" disabled={!chipScroll.left} onClick={() => scrollChips(-1)} className="tz-cust-chipnav">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <div ref={chipsRef} onScroll={updateChipScroll} className="tz-cust-chips" aria-label={`${activeTab} categories`}>
          {activeTab === 'avatars' ? (
            <>
              <button type="button" className={activeCategory === 'All' ? 'on' : ''} onClick={() => setActiveCategory('All')}>
                All<small>{ALL_AVATARS.length}</small>
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={activeCategory === cat}
                  className={activeCategory === cat ? 'on' : ''}
                  onClick={() => setActiveCategory(cat)}
                >
                  {cat}<small>{AVATAR_DATA[cat].length}</small>
                </button>
              ))}
            </>
          ) : (
            <>
              <button type="button" className={!catalogCategory ? 'on' : ''} onClick={() => setCatalogCategory('')}>
                All<small>{catalogItems.length}</small>
              </button>
              {catalogCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={catalogCategory === cat}
                  className={catalogCategory === cat ? 'on' : ''}
                  onClick={() => setCatalogCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </>
          )}
          </div>
          <button type="button" aria-label="Scroll categories right" disabled={!chipScroll.right} onClick={() => scrollChips(1)} className="tz-cust-chipnav">
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          <span className="tz-cust-count">{resultCount} {activeTab}</span>
        </div>
        </>
        )}

        <div className="tz-cust-scroll">
          {activeTab === 'banner' ? (
            bannerSource === 'custom' ? (
              selectedBanner && !selectedBanner.animeId ? (
                <div className="tz-banner-preview">
                  <img src={selectedBanner.image} alt="Your custom banner" />
                  <span>{selectedBanner.title}</span>
                </div>
              ) : (
                <p className="tz-cust-empty" role="status">Upload an image or paste a link above — it will preview here.</p>
              )
            ) : (bannerSource === 'yours' ? ownBannersLoading : catalogLoading) && !bannerOptions.length ? (
              <div role="status" className="tz-cust-empty flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin" /> Loading banners…
              </div>
            ) : visibleBannerOptions.length ? (
              <>
                <div className="tz-banner-grid">
                  {visibleBannerOptions.map((option) => {
                    const selected = selectedBanner?.image === option.image;
                    return (
                      <button key={`${option.animeId}-${option.image}`} type="button"
                        aria-label={`Select banner ${option.title}`} aria-pressed={selected}
                        onClick={() => setSelectedBanner(option)}
                        className={`tz-banner-card${selected ? ' on' : ''}`}>
                        {selected && <span className="tz-cust-check" aria-hidden="true"><Check size={12} strokeWidth={3.5} /></span>}
                        <img src={option.image} alt="" loading="lazy" decoding="async" />
                        <span title={option.title}>{option.title}</span>
                      </button>
                    );
                  })}
                </div>
                {bannerSource === 'catalog' && !bannerSearch.trim() && (
                  <button type="button" className="tz-banner-more" onClick={loadMoreCatalog} disabled={catalogLoading}>
                    {catalogLoading ? 'Loading…' : 'Load more banners'}
                  </button>
                )}
              </>
            ) : (
              <p className="tz-cust-empty" role="status">
                {bannerSource === 'yours'
                  ? (bannerOptions.length
                      ? `No saved or watched titles match “${bannerSearch.trim() || query.trim()}”.`
                      : 'No saved or watched titles yet — try Popular & trending, or upload your own.')
                  : 'No banners found. Try another search.'}
              </p>
            )
          ) : activeTab === 'avatars' ? (
            visibleAvatars.length ? (
              <div className="tz-cust-grid-avatars">
                {selectedAvatar && !ALL_AVATARS.some((item) => item.url === selectedAvatar) && (
                  <button
                    type="button"
                    aria-label="Select your uploaded avatar"
                    aria-pressed="true"
                    onClick={() => setSelectedAvatar(selectedAvatar)}
                    className="tz-cust-avatar on"
                  >
                    <span className="tz-cust-check" aria-hidden="true"><Check size={12} strokeWidth={3.5} /></span>
                    <img src={selectedAvatar} alt="Your uploaded avatar" decoding="async" />
                    <span>Your avatar</span>
                  </button>
                )}
                {visibleAvatars.map((item, index) => (
                  <button
                    key={`${item.category}-${item.url}`}
                    type="button"
                    aria-label={`Select avatar ${item.name || index}`}
                    aria-pressed={selectedAvatar === item.url}
                    onClick={() => setSelectedAvatar(item.url)}
                    className={`tz-cust-avatar${selectedAvatar === item.url ? ' on' : ''}`}
                  >
                    {selectedAvatar === item.url && (
                      <span className="tz-cust-check" aria-hidden="true"><Check size={12} strokeWidth={3.5} /></span>
                    )}
                    <img
                      src={item.url}
                      alt={item.name || `Avatar ${index}`}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(item.name || item.category)}&background=random`;
                      }}
                    />
                    {item.name && <span title={item.name}>{item.name}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <p className="tz-cust-empty" role="status">No avatars match “{query}”.</p>
            )
          ) : isLoading ? (
            <div role="status" className="tz-cust-empty flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin" /> Loading customization catalog…
            </div>
          ) : catalogError ? (
            <div role="alert" className="tz-cust-error">{catalogError} Close and reopen customization to retry.</div>
          ) : visibleCatalog.length ? (
            <div className={activeTab === 'frames' ? 'tz-cust-grid-frames' : 'tz-cust-grid-titles'}>
              {visibleCatalog.map((item) => {
                const selected = (activeTab === 'frames' ? selectedDecoration?.id : selectedTitle?.id) === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`Select ${item.item_name}`}
                    aria-pressed={selected}
                    onClick={() => (activeTab === 'frames' ? setSelectedDecoration(item) : setSelectedTitle(item))}
                    className={`tz-cust-card${selected ? ' on' : ''}`}
                  >
                    {selected && (
                      <span className="tz-cust-check" aria-hidden="true"><Check size={12} strokeWidth={3.5} /></span>
                    )}
                    {activeTab === 'frames' ? (
                      <div className="tz-cust-frame">
                        <div className="face">
                          {selectedAvatar || currentAvatar
                            ? <img src={selectedAvatar || currentAvatar} alt="" width="66" height="66" loading="lazy" decoding="async" />
                            : <User size={28} aria-hidden="true" />}
                        </div>
                        {item.animated_image_url && (
                          <img className="ring" src={item.animated_image_url} alt="" width="88" height="88" loading="lazy" decoding="async" />
                        )}
                      </div>
                    ) : item.animated_image_url ? (
                      <img className="tz-cust-titleimg" src={item.animated_image_url} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="tz-cust-titlechip"><Crown size={13} aria-hidden="true" />{item.item_name}</span>
                    )}
                    <h3 title={item.item_name}>{item.item_name}</h3>
                    <p className="cat">{item.category}</p>
                    <p className="price">{item.price_mana.toLocaleString()} Mana</p>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="tz-cust-empty" role="status">No {activeTab} match your search.</p>
          )}
        </div>

        <div className="tz-cust-foot">
          <p className="tz-cust-selected" role="status">
            Selected: <b>{selectedLabel}</b>
          </p>
          <button type="button" className="tz-cust-cancel" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="tz-cust-save"
            onClick={() => onSave({ avatar: selectedAvatar, frame: selectedDecoration, title: selectedTitle, banner: selectedBanner })}
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
