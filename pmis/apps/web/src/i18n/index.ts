import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { withArabicPlurals } from './arPlurals';

type Locale = 'en' | 'ar';
const saved = (): Locale => (localStorage.getItem('sham.locale') === 'ar' ? 'ar' : 'en');

// Neither catalogue is in the entry chunk (SKILLS-FIX-20261218-18): en.json and ar.json are each
// about a megabyte of source, and a reader only ever paints in one language at a time. The saved
// language loads as its own chunk before first render (main.tsx awaits ensureLocale), and the
// other language loads only if the reader switches to it. Arabic is a superset of the English
// keys (checked in index.test.ts), so an Arabic reader needs no English fallback bundle either.
// Tests register both bundles synchronously in test/setup.ts instead.
void i18n.use(initReactI18next).init({
  resources: {},
  lng: saved(), fallbackLng: 'en', interpolation: { escapeValue: false },
});

const loads = new Map<Locale, Promise<void>>();
function loadBundle(l: Locale): Promise<void> {
  let load = loads.get(l);
  if (!load) {
    load = (l === 'ar'
      ? import('./ar.json').then((m) => { i18n.addResourceBundle('ar', 'translation', withArabicPlurals(m.default), true, true); })
      : import('./en.json').then((m) => { i18n.addResourceBundle('en', 'translation', m.default, true, true); })
    ).catch((err: unknown) => { loads.delete(l); throw err; });
    loads.set(l, load);
  }
  return load;
}

/** Loads the catalogue chunk for `l` once (if needed) and switches to it. */
export function ensureLocale(l: Locale): Promise<void> {
  // Already-registered bundle (tests register both synchronously in test/setup.ts, or the chunk
  // loaded earlier): switch now, synchronously, exactly as when both catalogues were eager.
  if (i18n.hasResourceBundle(l, 'translation')) {
    void i18n.changeLanguage(l);
    return Promise.resolve();
  }
  return loadBundle(l).then(() => i18n.changeLanguage(l)).then(() => undefined);
}

/** Sets lang + dir on <html>; logical CSS does the rest. Resolves when the language is active. */
export function applyLocale(l: Locale): Promise<void> {
  localStorage.setItem('sham.locale', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  return ensureLocale(l);
}
/** N-009: "follow my device". A choice of this browser only (localStorage), so the saved light or dark of the profile is not touched; it follows prefers-color-scheme. */
const FOLLOW_KEY = 'sham.theme.system';
const deviceDark = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
export const themeFollowsDevice = (): boolean => localStorage.getItem(FOLLOW_KEY) === '1';
const paint = (t: 'light' | 'dark') => {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
};
export function setThemeFollowsDevice(on: boolean) {
  if (on) localStorage.setItem(FOLLOW_KEY, '1'); else localStorage.removeItem(FOLLOW_KEY);
  if (on) { const t = deviceDark() ? 'dark' : 'light'; localStorage.setItem('sham.theme', t); paint(t); }
}
/** An explicit light or dark choice (top-bar button, profile) ends the following. */
export function applyTheme(t: 'light' | 'dark') {
  localStorage.removeItem(FOLLOW_KEY);
  localStorage.setItem('sham.theme', t);
  paint(t);
}
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (themeFollowsDevice()) setThemeFollowsDevice(true); });
  if (themeFollowsDevice()) setThemeFollowsDevice(true);
}
export const currentLocale = (): Locale => (i18n.language === 'ar' ? 'ar' : 'en');
export const currentTheme = (): 'light' | 'dark' => (themeFollowsDevice() ? (deviceDark() ? 'dark' : 'light') : localStorage.getItem('sham.theme') === 'dark' ? 'dark' : 'light');
export default i18n;
