import { expect, test } from '@playwright/test';
import { login } from './helpers';
import { pickSelect } from './select';

// The main dashboard (contract 0.7.2) against the mock layer: EN/light and AR/dark (RTL, dark tokens), and a phone-sized screen.
const CASES = [
  { locale: 'en', theme: 'light', title: 'Dashboard', draft: /Draft/, rfi: 'Site RFI', dismantle: 'Dismantle', basisLive: /Live/ },
  { locale: 'ar', theme: 'dark', title: 'لوحة القيادة', draft: /مسودة/, rfi: 'جاهزية الموقع للتركيب (RFI)', dismantle: 'الفك', basisLive: /مباشر/ },
] as const;

for (const c of CASES) {
  test(`main dashboard: KPIs, charts, pipeline, filters, reference date, drill-down (${c.locale}/${c.theme})`, async ({ page }) => {
    // Cold start plus the full tour (six charts, filters, a saved snapshot and the drill-down to the Excel workbook) can pass
    // the 30 s default on a busy runner (the en/light cold-start reds of 2026-12-07/08), so this one test gets the same
    // headroom the a11y walk has. Each step keeps its own checks.
    test.setTimeout(120_000);
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('page-dashboard')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');
    if (c.theme === 'dark') await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(c.title);

    // headline
    await expect(page.getByTestId('dash-progress-value')).toContainText('%');
    await expect(page.getByTestId('dash-basis')).toHaveText(c.basisLive);
    await expect(page.getByTestId('dash-kpi-rfi')).toContainText(c.rfi);
    // Q121: the health index is approved (no draft label); the delay attribution keeps its draft label
    await expect(page.getByTestId('dash-health-draft')).toHaveCount(0);
    await expect(page.getByTestId('dash-delay-draft')).toHaveText(c.draft);
    await expect(page.getByTestId('dash-stream-DISMANTLE')).toContainText(c.dismantle);

    // ECharts draws SVG charts (status ring, streams, SLA, owners, delay, health gauge) and they are not blank
    for (const id of ['dash-status-chart', 'dash-streams-chart', 'dash-sla-chart', 'dash-issues-chart', 'dash-delay-chart', 'dash-health-gauge']) {
      const chart = page.getByTestId(id);
      await chart.scrollIntoViewIfNeeded();
      await expect(chart.locator('svg')).toBeVisible();
      await expect(chart.locator('svg path, svg rect').first()).toBeAttached();
      const box = await chart.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(80);
    }

    // the pipeline reuses the dashboard pipeline: ten nodes with rings and a gradient track
    const nodes = page.locator('[data-testid="dash-pipeline"] [data-testid^="pipe-node-"]');
    await expect(nodes).toHaveCount(10);
    await expect(page.locator('[data-testid="dash-pipeline"] .pipe-line i')).toBeAttached();

    // filters go to the request and change the view
    // the unified filter (screen `dashboard`): the region is a field of the sites tree, sent as `filter`
    const req = page.waitForRequest((r) => r.url().includes('/dashboard?') && r.url().includes('filter='));
    await page.getByTestId('filter-add').click();
    await page.getByTestId('filter-field-region_id').click();
    await page.getByTestId('filter-value-opt-5').click();
    await req;
    await expect(page).toHaveURL(/adv=/);
    await expect(page.getByTestId('filter-chip-0')).toBeVisible();
    await page.keyboard.press('Escape');
    await pickSelect(page, page.getByTestId('dash-filter-stream'), 'TE');
    await expect(page.locator('[data-testid="dash-pipeline"] [data-testid^="pipe-node-"]')).toHaveCount(4);
    // Q126: the view filter beside the stream filter (O&M keeps Final Closure only, so with TE nothing is left)
    await pickSelect(page, page.getByTestId('dash-filter-stream'), '');
    await pickSelect(page, page.getByTestId('dash-filter-view'), 'OM');
    await expect(page.locator('[data-testid="dash-pipeline"] [data-testid^="pipe-node-"]')).toHaveCount(1);

    // reference date: a saved snapshot, then back to today
    await page.getByTestId('dash-reset').click();
    await expect(page.getByTestId('dash-snapshot-kind-2026-10-31')).toBeVisible(); // Q127: the kind of each snapshot
    await page.getByTestId('dash-snapshot-2026-10-29').click();
    await expect(page.getByTestId('dash-basis')).toHaveAttribute('data-source', 'snapshot');
    await expect(page.getByTestId('dash-basis-note')).toBeVisible();
    await page.getByTestId('dash-today').click();
    await expect(page.getByTestId('dash-basis')).toHaveAttribute('data-source', 'live');

    // drill-down to the Excel workbook keeps the filters
    await page.getByTestId('filter-add').click();
    await page.getByTestId('filter-field-region_id').click();
    await page.getByTestId('filter-value-opt-1').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('dash-status-in_progress').click();
    await expect(page.getByTestId('page-sites')).toBeVisible();
    await expect(page).toHaveURL(/adv=/);
    await expect(page).toHaveURL(/dashboard_status=in_progress/);
  });
}

test('main dashboard on a phone: no horizontal page scroll, filters and cards stack', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addInitScript(() => { localStorage.setItem('workspace.locale', 'en'); localStorage.setItem('workspace.theme', 'light'); });
  await login(page, 'pm');
  await page.goto('/dashboard');
  await expect(page.getByTestId('dash-progress-value')).toBeVisible();
  await expect(page.getByTestId('dash-filters')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  // When the page is wider than the phone, name the widest elements that are not inside a scroll area, so the failure says what overflows.
  const wide = overflow > 1
    ? await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const clipped = (el: Element) => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
        return [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > vw + 1 && !clipped(e)).slice(0, 8)
          .map((e) => `${e.tagName} testid=${e.getAttribute('data-testid') ?? ''} right=${Math.round(e.getBoundingClientRect().right)} text=${(e.textContent ?? '').trim().slice(0, 30)}`).join(' | ');
      })
    : '';
  expect(overflow, `elements wider than the phone: ${wide}`).toBeLessThanOrEqual(1);
  const k = await page.getByTestId('dash-kpi-rfi').boundingBox();
  expect(k!.width).toBeGreaterThan(300);
});

test('main dashboard: a caller without the dashboard module is told so', async ({ page }) => {
  await login(page, 'reviewer');
  await page.goto('/dashboard');
  await expect(page.getByText('You cannot view the dashboard.')).toBeVisible();
  await expect(page.getByTestId('dash-retry')).toBeVisible();
});
