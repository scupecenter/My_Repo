import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * Web Vitals lab measurement, warn-first (docs/ops/perf-budgets.md).
 *
 * Opt-in only: PERF_VITALS=1. The normal e2e suite skips this file, so it can
 * never slow or break a merge. CI's perf job runs it against the production
 * build (vite preview) on a mid-range mobile viewport with 4x CPU throttling:
 * Slow 4G is the budgeted profile (LCP <= 2.5s, INP <= 200ms, CLS <= 0.1,
 * median of runs, evaluated by tools/perf/check-perf-budgets.mjs); Slow 3G is
 * measured report-only. This spec asserts only that metrics were captured;
 * budget verdicts (warn until a baseline is established) live in the tool.
 *
 * INP here is a lab proxy: the longest Event Timing duration of a real
 * interaction (typing + submit) on the sign-in screen. It is not field INP.
 */
const ON = process.env.PERF_VITALS === '1';
const RUNS = Number(process.env.PERF_RUNS ?? 3);
const ROUTE = process.env.PERF_ROUTE ?? '/login';
const OUT = process.env.PERF_VITALS_OUT ?? 'test-results/perf-vitals.json';

const PROFILES = [
  { name: 'mid-mobile-slow-4g', downloadKbps: 1600, uploadKbps: 750, latencyMs: 150 },
  { name: 'mid-mobile-slow-3g', downloadKbps: 400, uploadKbps: 400, latencyMs: 400 },
] as const;

interface VitalsRun {
  route: string;
  profile: string;
  run: number;
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
}

test.describe('web vitals (mid-range mobile, throttled)', () => {
  test.use({
    viewport: { width: 412, height: 823 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
  });

  for (const profile of PROFILES) {
    test(`measures LCP/INP/CLS on ${profile.name}`, async ({ context }) => {
      test.skip(!ON, 'opt-in: set PERF_VITALS=1 (CI perf job does)');
      test.setTimeout(240_000);
      const results: VitalsRun[] = [];

      for (let run = 1; run <= RUNS; run++) {
        const page = await context.newPage();
        await page.addInitScript(() => {
          const w = window as unknown as { __perfVitals: { lcpMs: number | null; cls: number; inpMs: number | null } };
          w.__perfVitals = { lcpMs: null, cls: 0, inpMs: null };
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) w.__perfVitals.lcpMs = e.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              const shift = e as unknown as { value: number; hadRecentInput: boolean };
              if (!shift.hadRecentInput) w.__perfVitals.cls += shift.value;
            }
          }).observe({ type: 'layout-shift', buffered: true });
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              const dur = (e as unknown as { duration: number }).duration;
              w.__perfVitals.inpMs = Math.max(w.__perfVitals.inpMs ?? 0, dur);
            }
          }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
        });

        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: profile.latencyMs,
          downloadThroughput: (profile.downloadKbps * 1000) / 8,
          uploadThroughput: (profile.uploadKbps * 1000) / 8,
        });

        await page.goto(ROUTE, { waitUntil: 'load' });
        await expect(page.getByTestId('login-form')).toBeVisible({ timeout: 60_000 });
        // A real interaction so Event Timing has something to measure (INP proxy).
        await page.getByTestId('login-identifier').fill('1001');
        await page.getByTestId('login-password').fill('perf-probe');
        await page.waitForTimeout(1_000);

        const vitals = await page.evaluate(() => {
          const w = window as unknown as { __perfVitals: { lcpMs: number | null; cls: number; inpMs: number | null } };
          return w.__perfVitals;
        });
        results.push({ route: ROUTE, profile: profile.name, run, lcpMs: vitals.lcpMs, inpMs: vitals.inpMs, cls: vitals.cls });
        await page.close();
      }

      // Capture must work; budget verdicts are the tool's job (warn-first).
      for (const r of results) {
        expect(r.lcpMs, `LCP captured on ${profile.name} run ${r.run}`).not.toBeNull();
        expect(r.cls, `CLS captured on ${profile.name} run ${r.run}`).not.toBeNull();
      }
      const existing: VitalsRun[] = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')) as VitalsRun[]) : [];
      mkdirSync('test-results', { recursive: true });
      writeFileSync(OUT, JSON.stringify([...existing, ...results], null, 2));
      console.info(`[perf-vitals] ${profile.name}: ${JSON.stringify(results)}`);
    });
  }
});
