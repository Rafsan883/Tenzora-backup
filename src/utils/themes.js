// Site themes (Settings > Theme). Colours live in src/index.css under
// html[data-theme="..."] CSS variables; this list only carries the picker
// swatches. "dark" is the default landing style, unchanged.
export const THEMES = [
  { id: 'dark', name: 'Dark', bg: '#050505', surface: '#1a1a1a', accent: '#ff2e63' },
  { id: 'anilist', name: 'AniList', bg: '#0b1622', surface: '#151f2e', accent: '#3db4f2' },
  { id: 'catppuccin', name: 'Catppuccin', bg: '#191926', surface: '#242438', accent: '#fab387' },
  { id: 'midnight', name: 'Midnight', bg: '#070b1a', surface: '#101736', accent: '#5865f2' },
  { id: 'sakura', name: 'Sakura', bg: '#1a0f14', surface: '#2a1620', accent: '#ff8fab' },
  { id: 'ocean', name: 'Ocean', bg: '#04141d', surface: '#0a2432', accent: '#22d3ee' },
  { id: 'forest', name: 'Forest', bg: '#07130c', surface: '#0f2417', accent: '#4ade80' },
  { id: 'sunset', name: 'Sunset', bg: '#190d08', surface: '#2c1710', accent: '#fb923c' },
  { id: 'mono', name: 'Mono', bg: '#0a0a0a', surface: '#1c1c1c', accent: '#ffffff' },
  { id: 'purple', name: 'Purple', bg: '#12081f', surface: '#1f1035', accent: '#a78bfa' },
  { id: 'rose', name: 'Rose', bg: '#1c0a10', surface: '#2e1119', accent: '#fb7185' },
  { id: 'cyber', name: 'Cyber', bg: '#050a0a', surface: '#0a1a1a', accent: '#2dd4bf' },
];

export const THEME_IDS = THEMES.map((theme) => theme.id);
export const THEME_STORAGE_KEY = 'tenzora_theme';

export function applyTheme(themeId, { persist = true } = {}) {
  const id = THEME_IDS.includes(themeId) ? themeId : 'dark';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = id;
  }
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, id); } catch { /* private mode */ }
  }
  return id;
}

export function storedTheme() {
  try {
    const id = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_IDS.includes(id) ? id : 'dark';
  } catch {
    return 'dark';
  }
}
