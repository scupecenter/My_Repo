import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { api } from './api/client';
import { ToastProvider } from './components/Toast';
import { applyLanguagePack, applyLocale, applyTheme, currentLocale, currentTheme, forgetLanguagePack, forgetMarketplacePackage, savedLanguageCode, savedMarketplacePackage, scheduleFullLocale } from './i18n';
import { applyAppearance, savedAppearance } from './lib/appearance';
import { applyBrand, savedBrand } from './lib/brands';
import { applyMotion, currentMotion } from './lib/motion';
import { applyMobilePerfProfile } from './lib/mobilePerf';
import './styles/index.css';
import './styles/motion.css';

const savedPack = savedLanguageCode();
const savedPackage = savedMarketplacePackage();
if (savedPack) document.documentElement.lang = savedPack;
else void applyLocale(currentLocale(), false); // core only: the full catalogue is scheduled after first paint
applyTheme(currentTheme());
applyBrand(savedBrand());
applyMotion(currentMotion());
applyAppearance(savedAppearance());
applyMobilePerfProfile();

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

async function boot() {
  // SKILLS-FIX-20261218-18 (LCP): render at once — the signed-out language core for both languages
  // is already in the entry chunk, so no screen paints in the wrong language or with raw keys and
  // first paint no longer serialises behind a ~1MB catalogue download. The full catalogue loads
  // idle after first paint (scheduleFullLocale below) or immediately on entering the signed-in area.
  // Swap mocks for the real API with VITE_USE_MOCKS=false (see README).
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { worker } = await import('./mocks/browser');
    await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
    // Hybrid (VITE_REAL_API=auth-users): every API route goes to the real server or answers 501 not_available (mocks/realApi.ts); no demo
    // session is created for the real user any more (P0 of the 2026-11-17 audit).
  }
  if (savedPack) {
    try {
      if (savedPackage) {
        const pack = await api.get<{ code: string; dir: 'ltr' | 'rtl'; translations: Record<string, string> }>(
          `/settings/marketplace/packages/${savedPackage}/translations`);
        await applyLanguagePack(pack.code, pack.dir, pack.translations);
      } else {
        const pack = await api.get<{ dir: 'ltr' | 'rtl'; translations: Record<string, string> }>(`/settings/languages/${savedPack}`);
        await applyLanguagePack(savedPack, pack.dir, pack.translations);
      }
    } catch (e) {
      // A wiped or disabled pack/package is forgotten; a transient or signed-out failure keeps workspace.locale for the next start.
      if ((e as { status?: number }).status === 404) { forgetMarketplacePackage(); forgetLanguagePack(savedPack); }
      else { document.documentElement.lang = currentLocale(); document.documentElement.dir = currentLocale() === 'ar' ? 'rtl' : 'ltr'; }
    }
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        {/* react-router 7 navigates inside React.startTransition by default; false keeps the v6 behavior (the screens render each navigation at once) */}
        <BrowserRouter useTransitions={false}>
          {/* StepUp/ChangePreview providers mount inside App's Gate (signed-in only, lazy):
              a /login visitor does not download the dialog/two-factor code they wrap. */}
          <ToastProvider>
            <AppErrorBoundary><App /></AppErrorBoundary>
          </ToastProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}
void boot().then(() => scheduleFullLocale());
