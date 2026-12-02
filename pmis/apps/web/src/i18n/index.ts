import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import ar from './ar.json';
import { withArabicPlurals } from './arPlurals';

export type Locale = 'en' | 'ar';
/** 3913: the appearance cache (pmis.appearance) may carry the language dimension (the organization default or the personal one) before /me answers. */
const savedAppearanceLang = (): Locale | null => {
  try {
    const raw = JSON.parse(localStorage.getItem('pmis.appearance') ?? 'null') as { language?: unknown } | null;
    return raw?.language === 'ar' || raw?.language === 'en' ? raw.language : null;
  } catch { return null; }
};
const saved = (): Locale => (localStorage.getItem('pmis.locale') === 'ar' ? 'ar' : localStorage.getItem('pmis.locale') === 'en' ? 'en' : savedAppearanceLang() ?? 'en');

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: withArabicPlurals(ar) } },
  lng: saved(), fallbackLng: 'en', interpolation: { escapeValue: false },
});

/** 3913: paints lang + dir without remembering the choice (the appearance preview and the organization default use this; an explicit choice uses applyLocale). */
export function paintLocale(l: Locale) {
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  void i18n.changeLanguage(l);
}
/** Sets lang + dir on <html>; logical CSS does the rest. */
export function applyLocale(l: Locale) {
  localStorage.setItem('pmis.locale', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  void i18n.changeLanguage(l);
}
/** N-009: "follow my device". A choice of this browser only (localStorage), so the saved light or dark of the profile is not touched; it follows prefers-color-scheme. */
const FOLLOW_KEY = 'pmis.theme.system';
const deviceDark = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
export const themeFollowsDevice = (): boolean => localStorage.getItem(FOLLOW_KEY) === '1';
const paint = (t: 'light' | 'dark') => {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
};
export function setThemeFollowsDevice(on: boolean) {
  if (on) localStorage.setItem(FOLLOW_KEY, '1'); else localStorage.removeItem(FOLLOW_KEY);
  if (on) { const t = deviceDark() ? 'dark' : 'light'; localStorage.setItem('pmis.theme', t); paint(t); }
}
/** An explicit light or dark choice (top-bar button, profile) ends the following. */
export function applyTheme(t: 'light' | 'dark') {
  localStorage.removeItem(FOLLOW_KEY);
  localStorage.setItem('pmis.theme', t);
  paint(t);
}
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (themeFollowsDevice()) setThemeFollowsDevice(true); });
  if (themeFollowsDevice()) setThemeFollowsDevice(true);
}
export const currentLocale = (): Locale => (i18n.language === 'ar' ? 'ar' : 'en');
export const currentTheme = (): 'light' | 'dark' => (themeFollowsDevice() ? (deviceDark() ? 'dark' : 'light') : localStorage.getItem('pmis.theme') === 'dark' ? 'dark' : 'light');
export default i18n;
