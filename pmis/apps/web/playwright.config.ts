import { defineConfig } from '@playwright/test';

// Chromium is preinstalled; no `playwright install`. Override with PW_CHROMIUM_PATH if needed.
const executablePath = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'e2e',
  // Lazy route chunks (N-020) transform on first navigation in the dev server; a cold Settings/Inbox chunk
  // under parallel workers outlasts a 15s expect budget (12 e2e first-touch timeouts on 2026-12-15), so the
  // expect budget covers a cold chunk load and the test budget covers login plus that first navigation.
  timeout: 60_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5174', viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } },
  webServer: { command: 'npx vite --port 5174 --strictPort', url: 'http://localhost:5174/login', // PERF_PREVIEW=1: the CI perf job serves the production build itself (vite preview) for Web Vitals measurement; reuse it instead of starting the dev server.
    reuseExistingServer: !process.env.CI || process.env.PERF_PREVIEW === '1', timeout: 60_000 },
});

