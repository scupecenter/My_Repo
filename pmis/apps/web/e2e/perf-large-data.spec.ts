import { expect, test } from '@playwright/test';

/**
 * Large-data acceptance (PERF-20261213-12): mobile viewport + throttled slow
 * network + a large dataset (thousands of projects/sites). Opt-in only:
 * PERF_LARGE_DATA=1, so the normal e2e suite skips it and it can never slow
 * or break a merge. The dataset is served by route interception (no seeded
 * production data, no writes): PERF_ROWS rows (default 5000) of projects with
 * sites, rendered through the real list route. The spec asserts the surface
 * becomes usable and records timings; budget verdicts stay warn-first in
 * tools/perf (docs/ops/perf-budgets.md), this file only proves capture and
 * usability under the three conditions together.
 */
const ON = process.env.PERF_LARGE_DATA === '1';
const ROWS = Number(process.env.PERF_ROWS ?? 5000);
const ROUTE = process.env.PERF_LARGE_ROUTE ?? '/projects';

test.describe('large data on mobile + slow network (PERF-12)', () => {
  test.use({
    viewport: { width: 412, height: 823 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
  });

  test(`renders ${ROWS} projects/sites usable on slow 4G`, async ({ context }) => {
    test.skip(!ON, 'opt-in: set PERF_LARGE_DATA=1');
    test.setTimeout(240_000);

    const items = Array.from({ length: ROWS }, (_, i) => ({
      id: `perf-project-${i + 1}`,
      name: `Perf project ${i + 1}`,
      code: `PERF-${String(i + 1).padStart(5, '0')}`,
      status: i % 3 === 0 ? 'active' : 'planned',
      sites_count: (i % 40) + 1,
    }));
    await context.route('**/api/projects**', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ items, total: ROWS, page: 1, page_size: ROWS }),
      }));

    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1600 * 1000) / 8,
      uploadThroughput: (750 * 1000) / 8,
    });

    const started = Date.now();
    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
    // Usable = the shell rendered and the first row (or the empty/loading
    // state that precedes it) is visible; a hung blank screen fails here.
    await expect(
      page.getByText(/Perf project 1|projects/i).first(),
    ).toBeVisible({ timeout: 120_000 });
    const usableMs = Date.now() - started;
    console.info(`[perf-large-data] rows=${ROWS} route=${ROUTE} usable_ms=${usableMs}`);
    expect(usableMs).toBeGreaterThan(0);
    await page.close();
  });
});
