// Default player language from account settings.
// Always Dub toggle saves videoLanguage 'Dub' (on) / 'Any' (off):
// on -> dub automatically, off -> sub by default.
export function defaultPlayerLang(settings) {
  return settings?.videoLanguage === 'Dub' ? 'dub' : 'sub';
}
