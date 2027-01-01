import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Search, Crown, Loader2, User, ChevronLeft, ChevronRight } from 'lucide-react';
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

export default function AvatarModal({ isOpen, onClose, onSave, currentAvatar = '', currentFrame = null, currentTitle = null, decorations = [], titles = [], isLoading = false, catalogError = null }) {
  const [activeTab, setActiveTab] = useState('avatars');
  const [activeCategory, setActiveCategory] = useState(() => findCategoryForAvatar(currentAvatar));
  const [selectedAvatar, setSelectedAvatar] = useState(currentAvatar);
  const [selectedDecoration, setSelectedDecoration] = useState(currentFrame);
  const [selectedTitle, setSelectedTitle] = useState(currentTitle);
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
      setActiveCategory(findCategoryForAvatar(currentAvatar));
      setQuery('');
      setCatalogCategory('');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentAvatar, currentFrame, currentTitle]);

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
  const resultCount = activeTab === 'avatars' ? visibleAvatars.length : visibleCatalog.length;
  const selectedLabel = activeTab === 'avatars'
    ? (ALL_AVATARS.find((item) => item.url === selectedAvatar)?.name || 'Current avatar')
    : activeTab === 'frames'
      ? (selectedDecoration ? selectedDecoration.item_name : 'No frame selected')
      : (selectedTitle ? selectedTitle.item_name : 'No title selected');

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-3 md:p-6">
      <div className="tz-cust-backdrop" onClick={onClose} />

      <div role="dialog" aria-modal="true" aria-labelledby="avatar-customization-title" className="tz-cust animate-in fade-in zoom-in duration-300">
        <div className="tz-cust-head">
          <div>
            <h2 id="avatar-customization-title">Profile Customization</h2>
            <p>Pick an avatar, frame and title — then save.</p>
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

        <div className="tz-cust-scroll">
          {activeTab === 'avatars' ? (
            visibleAvatars.length ? (
              <div className="tz-cust-grid-avatars">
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
            onClick={() => onSave({ avatar: selectedAvatar, frame: selectedDecoration, title: selectedTitle })}
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
