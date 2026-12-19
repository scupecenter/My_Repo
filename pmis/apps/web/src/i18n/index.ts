import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import ar from './ar.json';
import { withArabicPlurals } from './arPlurals';

type Locale = 'en' | 'ar';
const saved = (): Locale => (localStorage.getItem('sham.locale') === 'ar' ? 'ar' : 'en');

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: withArabicPlurals(ar) } },
  lng: saved(), fallbackLng: 'en', interpolation: { escapeValue: false },
});

/** Sets lang + dir on <html>; logical CSS does the rest. */
export function applyLocale(l: Locale) {
  localStorage.removeItem('sham.marketplacePackage');
  localStorage.setItem('sham.locale', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  void i18n.changeLanguage(l);
}
/** An added language pack: applied now and saved in sham.locale, so the next start loads the same pack again (main.tsx). */
export async function applyLanguagePack(code: string, dir: 'ltr' | 'rtl', translations: Record<string, string>) {
  i18n.addResourceBundle(code, 'translation', translations, true, true);
  localStorage.setItem('sham.locale', code);
  document.documentElement.lang = code;
  document.documentElement.dir = dir;
  await i18n.changeLanguage(code);
}
/** The saved added-language code at start, or null for the built-in Arabic/English. */
export const savedLanguageCode = (): string | null => {
  const code = localStorage.getItem('sham.locale') ?? '';
  return code !== 'en' && code !== 'ar' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(code) ? code : null;
};
/** The Marketplace language-package key behind the saved code, so boot reloads its translations. */
export const savedMarketplacePackage = (): string | null => {
  const key = localStorage.getItem('sham.marketplacePackage') ?? '';
  return /^[a-z][a-z0-9_-]{1,60}$/.test(key) ? key : null;
};
export function rememberMarketplacePackage(key: string) {
  localStorage.setItem('sham.marketplacePackage', key);
}
export function forgetMarketplacePackage() {
  localStorage.removeItem('sham.marketplacePackage');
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
