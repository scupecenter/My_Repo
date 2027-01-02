import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { coreAr, coreEn } from 'virtual:i18n-core';
import { withArabicPlurals } from './arPlurals';

type Locale = 'en' | 'ar';
const saved = (): Locale => (localStorage.getItem('workspace.locale') === 'ar' ? 'ar' : 'en');

// SKILLS-FIX-20261218-18 (LCP): first paint never waits for a ~1MB catalogue. The signed-out core
// (login/auth/common and the session-gate namespaces, extracted from en.json/ar.json at build time
// by the i18nCore plugin in vite.config.ts — single source, no copied strings) rides in the entry
// chunk for BOTH languages, so /login and every signed-out screen paint immediately in the saved
// language and a language switch on those screens is instant. The full catalogue is still its own
// lazy chunk per language: it loads after first paint (scheduleFullLocale, called by main.tsx),
// on entering the signed-in area (App Gate), or on a signed-in language switch — and the moment it
// lands it overwrites the core and re-renders, so no screen keeps a raw key. Arabic is a superset
// of the English keys (checked in index.test.ts), so no English fallback bundle is needed either.
// Tests register both full bundles synchronously in test/setup.ts instead.
void i18n.use(initReactI18next).init({
  resources: { en: { translation: coreEn }, ar: { translation: coreAr } },
  lng: saved(), fallbackLng: 'en', interpolation: { escapeValue: false },
});

const loads = new Map<Locale, Promise<void>>();
const areaLoaders = {
  ar: import.meta.glob<Record<string, string | Record<string, unknown>>>('./ar/*.json', { import: 'default' }),
  en: import.meta.glob<Record<string, string | Record<string, unknown>>>('./en/*.json', { import: 'default' }),
};
async function loadAreas(l: Locale): Promise<Record<string, string | Record<string, unknown>>> {
  const parts = await Promise.all(Object.values(areaLoaders[l]).map((load) => load()));
  return Object.assign({}, ...parts);
}
const fullLoaded = new Set<Locale>();
function loadFull(l: Locale): Promise<void> {
  if (fullLoaded.has(l)) return Promise.resolve();
  let load = loads.get(l);
  if (!load) {
    // ARC-20: the catalogue ships as per-area files (i18n/<lang>/<area>.json,
    // generated bundle ar.json/en.json is for tests); merge the areas here.
    load = loadAreas(l).then((bundle) => {
      i18n.addResourceBundle(l, 'translation', l === 'ar' ? withArabicPlurals(bundle as Record<string, string>) : bundle, true, true);
    }).then(() => {
      fullLoaded.add(l);
      // The core painted already; announce the fuller bundle so mounted screens re-render with it.
      if ((i18n.language === 'ar' ? 'ar' : 'en') === l) i18n.emit('languageChanged', l);
    }).catch((err: unknown) => { loads.delete(l); throw err; });
    loads.set(l, load);
  }
  return load;
}

/**
 * Switches to `l` now (the core is always registered, and tests register the full bundles), and —
 * unless `full` is false — loads the full catalogue chunk in the background, resolving when it has
 * landed. Signed-out callers pass full=false so /login never downloads the catalogue it does not
 * paint with; main.tsx schedules it after first paint instead.
 */
export function ensureLocale(l: Locale, full = true): Promise<void> {
  void i18n.changeLanguage(l);
  return full ? loadFull(l) : Promise.resolve();
}

/** Loads the full catalogue for the current language once the page is idle after first paint. */
export function scheduleFullLocale(): void {
  const start = () => { void loadFull(saved()).catch(() => undefined); };
  // A few seconds of quiet first: the catalogue parse must not compete with the login paint, its
  // fonts or its public-settings calls. Entering the signed-in area loads it immediately anyway.
  setTimeout(() => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      window.requestIdleCallback(start, { timeout: 5000 });
    } else start();
  }, 4000);
}

let languageGeneration = 0;
/** A newer language choice (or a disable/wipe) invalidates a pack fetch still in flight. */
export const nextLanguageGeneration = (): number => ++languageGeneration;
/** Sets lang + dir on <html>; logical CSS does the rest. Resolves when the language is active. */
export function applyLocale(l: Locale, full = true): Promise<void> {
  nextLanguageGeneration();
  localStorage.removeItem('workspace.marketplacePackage');
  localStorage.setItem('workspace.locale', l);
  localStorage.setItem('workspace.locale.builtin', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  return ensureLocale(l, full);
}
/** An added language pack (Settings > Data > Activation, or an FT-32 marketplace package): applied now and saved in workspace.locale, so the next start loads the same pack again (main.tsx). */
export async function applyLanguagePack(code: string, dir: 'ltr' | 'rtl', translations: Record<string, string>,
  generation?: number) {
  if (generation !== undefined && generation !== languageGeneration) return;
  nextLanguageGeneration();
  const before = localStorage.getItem('workspace.locale');
  if (before === 'en' || before === 'ar') localStorage.setItem('workspace.locale.builtin', before);
  i18n.addResourceBundle(code, 'translation', translations, true, true);
  localStorage.setItem('workspace.locale', code);
  document.documentElement.lang = code;
  document.documentElement.dir = dir;
  await i18n.changeLanguage(code);
}
/** The pack was disabled or wiped: return at once to the last built-in language chosen. */
export function forgetLanguagePack(code: string): Locale | null {
  if (savedLanguageCode() !== code) return null;
  const back: Locale = localStorage.getItem('workspace.locale.builtin') === 'ar' ? 'ar' : 'en';
  void applyLocale(back);
  return back;
}
/** The saved added-language code at start, or null for the built-in Arabic/English. */
export const savedLanguageCode = (): string | null => {
  const code = localStorage.getItem('workspace.locale') ?? '';
  return code !== 'en' && code !== 'ar' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(code) ? code : null;
};
/** The Marketplace language-package key behind the saved code, so boot reloads its translations. */
export const savedMarketplacePackage = (): string | null => {
  const key = localStorage.getItem('workspace.marketplacePackage') ?? '';
  return /^[a-z][a-z0-9_-]{1,60}$/.test(key) ? key : null;
};
export function rememberMarketplacePackage(key: string) {
  localStorage.setItem('workspace.marketplacePackage', key);
}
export function forgetMarketplacePackage() {
  localStorage.removeItem('workspace.marketplacePackage');
}
/** N-009: "follow my device". A choice of this browser only (localStorage), so the saved light or dark of the profile is not touched; it follows prefers-color-scheme. */
const FOLLOW_KEY = 'workspace.theme.system';
const deviceDark = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
export const themeFollowsDevice = (): boolean => localStorage.getItem(FOLLOW_KEY) === '1';
const paint = (t: 'light' | 'dark') => {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
};
export function setThemeFollowsDevice(on: boolean) {
  if (on) localStorage.setItem(FOLLOW_KEY, '1'); else localStorage.removeItem(FOLLOW_KEY);
  if (on) { const t = deviceDark() ? 'dark' : 'light'; localStorage.setItem('workspace.theme', t); paint(t); }
}
/** An explicit light or dark choice (top-bar button, profile) ends the following. */
export function applyTheme(t: 'light' | 'dark') {
  localStorage.removeItem(FOLLOW_KEY);
  localStorage.setItem('workspace.theme', t);
  paint(t);
}
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (themeFollowsDevice()) setThemeFollowsDevice(true); });
  if (themeFollowsDevice()) setThemeFollowsDevice(true);
}
export const currentLocale = (): Locale => (i18n.language === 'ar' ? 'ar' : 'en');
export const currentTheme = (): 'light' | 'dark' => (themeFollowsDevice() ? (deviceDark() ? 'dark' : 'light') : localStorage.getItem('workspace.theme') === 'dark' ? 'dark' : 'light');
export default i18n;
