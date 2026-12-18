import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import { withArabicPlurals } from './arPlurals';

type Locale = 'en' | 'ar';
const saved = (): Locale => (localStorage.getItem('sham.locale') === 'ar' ? 'ar' : 'en');

// English is the fallback and the default first paint, so it stays in the entry chunk. The Arabic
// catalogue is the same size again and is only needed when Arabic is the chosen language, so it
// loads as its own chunk (N-020): an English /login never downloads or parses it, and an Arabic
// boot awaits ensureLocale before first render (main.tsx), so no screen paints in the wrong
// language. Tests register the Arabic bundle synchronously in test/setup.ts instead.
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: saved(), fallbackLng: 'en', interpolation: { escapeValue: false },
});

let arabicLoad: Promise<void> | null = null;
/** Loads the Arabic catalogue chunk once and switches to it; English needs no load. */
export function ensureLocale(l: Locale): Promise<void> {
  if (l === 'en') return i18n.changeLanguage('en').then(() => undefined);
  // Already-registered bundle (tests register it synchronously in test/setup.ts): switch now,
  // synchronously, exactly as when both catalogues were in the entry chunk.
  if (i18n.hasResourceBundle('ar', 'translation')) {
    void i18n.changeLanguage('ar');
    return Promise.resolve();
  }
  arabicLoad ??= import('./ar.json').then((m) => {
    i18n.addResourceBundle('ar', 'translation', withArabicPlurals(m.default), true, true);
  });
  return arabicLoad.then(() => i18n.changeLanguage('ar')).then(() => undefined);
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
