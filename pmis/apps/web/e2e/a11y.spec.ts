import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers';

// Accessibility gate (axe-core): the main screens, EN/light and AR/dark, against the mock layer. The test fails on violations of impact
// "moderate", "serious" or "critical" (engines batch 3/3); "minor" is printed in the log and does not fail. Each failure names the rule, the count and
// the first selectors so it can be fixed without a rerun. Tags: WCAG 2.0 and 2.1 level A and AA.
// Known issue, not fixed here: the header row of the virtual lists carries role="row" outside a grid (Sites). It is listed so the gate stays on for every
// other rule and every other screen; remove the entry when the list header is rebuilt on a real grid.
const KNOWN = new Set(['aria-required-parent']);
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function scan(page: Page, name: string, into?: string[]) {
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  // V10: scrollable regions must be keyboard-reachable. Run the rule explicitly and fail on it at any impact,
  // so a tag/impact change in axe cannot silently drop it from this gate.
  const scrollRes = await new AxeBuilder({ page }).withRules(['scrollable-region-focusable']).analyze();
  const violations = [...res.violations, ...scrollRes.violations.filter((v) => !res.violations.some((x) => x.id === v.id))];
  const soft = violations.filter((v) => v.id !== 'scrollable-region-focusable' && v.impact === 'minor');
  if (soft.length) console.log(`a11y ${name}: ${soft.length} minor: ${soft.map((v) => `${v.id}(${v.nodes.length})`).join(', ')}`);
  const hard = violations.filter((v) => (v.id === 'scrollable-region-focusable' || v.impact === 'moderate' || v.impact === 'serious' || v.impact === 'critical') && !KNOWN.has(v.id));
  const report = hard.map((v) => `${v.impact} ${v.id} x${v.nodes.length}: ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n    ')}`);
  if (into) { into.push(...report.map((r) => `[${name}] ${r}`)); return; }
  expect(report, `${name}\n${report.join('\n')}`).toEqual([]);
}

// Every screen is proven rendered by its own page testid before scanning;
// settings and connect land on their canonical routes after the redirect.
const PAGES: { name: string; path: string; testid: string; finalPath?: string }[] = [
  { name: 'dashboard', path: '/dashboard', testid: 'page-dashboard' },
  { name: 'site-master', path: '/sites', testid: 'page-sites' },
  { name: 'approvals', path: '/approvals', testid: 'page-approvals' },
  { name: 'data-hub', path: '/data-hub', testid: 'page-data-hub' },
  { name: 'projects', path: '/projects', testid: 'project-picker-header' },
  { name: 'settings', path: '/settings', testid: 'page-settings', finalPath: '/admin/settings/all' },
  { name: 'reports', path: '/reports', testid: 'page-reports' },
  { name: 'connect', path: '/connect', testid: 'page-connect', finalPath: '/connect/chat' },
];

for (const c of [{ locale: 'en', theme: 'light' }, { locale: 'ar', theme: 'dark' }] as const) {
  test(`a11y: sign-in page (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
    await page.goto('/login');
    await expect(page.getByTestId('login-submit')).toBeVisible();
    await scan(page, `login ${c.locale}/${c.theme}`);
  });

  test(`a11y: main screens (${c.locale}/${c.theme})`, async ({ page }) => {
    // One test walks eight screens against a dev server that compiles each screen on first visit; on a busy runner that takes 25 s or more,
    // so the shared 30 s limit of the suite is too tight for this one test. Each step keeps its own checks.
    test.setTimeout(240_000);
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    const found: string[] = [];
    for (const p of PAGES) {
      await page.goto(p.path);
      // The dev server compiles each screen on first visit; on a busy runner that takes far longer than
      // Playwright's 5 s default (the dashboard is the first screen of this walk), so wait up to 30 s.
      await expect(page.getByTestId(p.testid)).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`${p.finalPath ?? p.path}(\\?|#|$)`), { timeout: 30_000 });
      await page.waitForLoadState('networkidle');
      await scan(page, `${p.name} ${c.locale}/${c.theme}`, found);
    }
    expect(found, found.join('\n')).toEqual([]);
  });
}

// SKILLS-FIX-20261218-13 rendered check: on a phone viewport the bottom tab
// bar is fully inside the viewport (not clipped by the home-indicator area)
// and the document opts into viewport-fit=cover so safe-area insets apply.
test('safe-area: bottom tab bar inside phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'pm');
  // The phone tab bar is off by default (field_first.tab_bar); turn it on
  // through the settings API so the rendered bar can be measured.
  await page.evaluate(async () => {
    const cur = await (await fetch('/api/v1/settings/ui-features', { credentials: 'include' })).json();
    const put = await fetch('/api/v1/settings/ui-features', {
      method: 'PUT', credentials: 'include',
      headers: { 'content-type': 'application/json', 'if-match': `"${cur.version ?? 0}"` },
      body: JSON.stringify({ sections: { field_first: { tab_bar: true, pull_refresh: false, one_hand: false } }, reason: 'Safe-area e2e' }),
    });
    if (!put.ok) throw new Error(`PUT /api/v1/settings/ui-features failed: ${put.status} ${await put.text()}`);
  });
  await page.goto('/dashboard');
  const bar = page.getByTestId('tabbar');
  await expect(bar).toBeVisible({ timeout: 30_000 });
  const box = await bar.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(844 + 1);
  const meta = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(meta).toContain('viewport-fit=cover');
});
