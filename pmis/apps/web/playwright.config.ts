import { defineConfig } from '@playwright/test';

// Chromium is preinstalled; no `playwright install`. Override with PW_CHROMIUM_PATH if needed.
const executablePath = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';

// In CI the suite runs against the built app, not the dev server: the dev server transforms the
// lazy route chunks (N-020) and the module graph on navigation, so under parallel workers a
// first-touch page can stay on the Loading skeleton past the 30s expect budget (2026-12-18:
// run 50360147928, 4 such failures with their ar counterparts passing; main run 50351664923, 7).
// Building with the mock layer on and serving the bundle with vite preview (the same arrangement
// the CI perf job already uses for Web Vitals) removes that transform from every navigation.
// Local runs keep the dev server. PERF_PREVIEW=1 keeps reusing the perf job's own preview server.
const serveBuiltApp = Boolean(process.env.CI) && process.env.PERF_PREVIEW !== '1';
// CI shards: each shard serves the one prebuilt mock bundle on its own port
// (PW_PORT/PW_PREBUILT set by ci.yml), so the CI shards run in parallel without
// rebuilding the app or colliding on one preview port. ci.yml runs 2 shards:
// 4 oversubscribed the 4-vCPU runner and inflated per-test times past the
// 60s test budget (2026-12-23 #4365 Web, #4371 Web).
const port = Number(process.env.PW_PORT ?? 5174);
const prebuilt = process.env.PW_PREBUILT === '1';

export default defineConfig({
  testDir: 'e2e',
  // The expect budget still covers a cold chunk load on a local dev server, and the test budget
  // covers login plus that first navigation (12 e2e first-touch timeouts on 2026-12-15).
  timeout: 60_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } },
  webServer: { command: prebuilt ? `npx vite preview --port ${port} --strictPort --bypass-lock` : serveBuiltApp ? `VITE_USE_MOCKS=true npx vite build && npx vite preview --port ${port} --strictPort --bypass-lock` : `npx vite --port ${port} --strictPort`, url: `http://localhost:${port}/login`,
    reuseExistingServer: !process.env.CI || process.env.PERF_PREVIEW === '1', timeout: 120_000 },
});

