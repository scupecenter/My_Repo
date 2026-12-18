import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { StepUpProvider } from './components/StepUp';
import { ToastProvider } from './components/Toast';
import { ChangePreviewProvider } from './components/ChangePreview';
import { applyLocale, applyTheme, currentLocale, currentTheme, ensureLocale } from './i18n';
import { applyAppearance, savedAppearance } from './lib/appearance';
import { applyBrand, savedBrand } from './lib/brands';
import { applyMotion, currentMotion } from './lib/motion';
import { applyMobilePerfProfile } from './lib/mobilePerf';
import './styles/index.css';
import './styles/motion.css';

applyLocale(currentLocale());
applyTheme(currentTheme());
applyBrand(savedBrand());
applyMotion(currentMotion());
applyAppearance(savedAppearance());
applyMobilePerfProfile();

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

async function boot() {
  // The language catalogues are lazy chunks (SKILLS-FIX-20261218-18); load the saved language
  // before first render so no screen paints in the wrong language or with raw keys. A failed
  // chunk (for example a stale index.html after a deploy) falls back to the other language and
  // still renders, rather than leaving a blank page.
  try {
    await ensureLocale(currentLocale());
  } catch {
    await ensureLocale(currentLocale() === 'ar' ? 'en' : 'ar').catch(() => undefined);
  }
  // Swap mocks for the real API with VITE_USE_MOCKS=false (see README).
  if (import.meta.env.VITE_USE_MOCKS === 'true') {
    const { worker } = await import('./mocks/browser');
    await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
    // Hybrid (VITE_REAL_API=auth-users): every API route goes to the real server or answers 501 not_available (mocks/realApi.ts); no demo
    // session is created for the real user any more (P0 of the 2026-11-17 audit).
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        {/* react-router 7 navigates inside React.startTransition by default; false keeps the v6 behavior (the screens render each navigation at once) */}
        <BrowserRouter useTransitions={false}>
          <ToastProvider>
            <StepUpProvider>
              <ChangePreviewProvider>
                <App />
              </ChangePreviewProvider>
            </StepUpProvider>
          </ToastProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}
void boot();
