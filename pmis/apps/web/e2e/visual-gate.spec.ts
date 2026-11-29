import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

/**
 * Screen gate (DS-8): the main screens on the demo data (no API, no database), at desktop 1440 and phone 390, in the EN/AR and light/dark looks.
 * Every screen gets two hard checks: axe (serious and critical only, same rules as a11y.spec.ts) and no horizontal page scroll at 390.
 * It can also save the images (SHOTS_DIR) and compare them with reference images (VISUAL_COMPARE=1).
 *
 * CI cost: by default a small subset runs, en-light at 1440 and ar-dark at 390 (together they cover phone, RTL and dark).
 *   VISUAL_FULL=1            all four looks at both widths (8 tests).
 *   VISUAL_LOOKS=en-dark,... pick looks; VISUAL_WIDTHS=1440,390 pick widths (both override the default subset).
 *   SHOTS_DIR=<dir>          save every screen as <look>-<width>-<NN>-<screen>.png (default: none).
 *   VISUAL_COMPARE=1         compare with the reference images in e2e/visual-gate.spec.ts-snapshots (write them with --update-snapshots).
 *                            References depend on the browser and fonts of the machine, so create them where they will be compared.
 */
const KNOWN = new Set(['aria-required-parent']); // same known list entry as a11y.spec.ts (virtual list header row)
interface Finding { key: string; msg: string }
/**
 * Findings the first runs of this gate made on the existing screens (key = screen|rule, any look). They are printed in the log as "known" and do not fail
 * the run, so the gate is green today and fails on anything new or on a regression of a screen that was clean. Each one is an app fix for its owner;
 * delete the entry when it is fixed, and the gate then holds that screen to the rule.
 *   aria-required-children  Home list and Site Master virtual list: role=list / grid rows without the required children.
 *   color-contrast          the small "back to sites" link on Site Master and its tabs.
 *   sideways / edge         the 390 px page is wider than the screen: Dashboard risk matrix card, Home in Arabic, and the Site Master section tab strip in Arabic.
 */
const KNOWN_FINDINGS = new Set([
  'home|aria-required-children', 'site-master|aria-required-children', 'site-master|color-contrast', 'site-tab-documents|color-contrast', 'site-tab-snags|color-contrast',
  'home|sideways', 'home|edge', 'dashboard|sideways', 'dashboard|edge', 'command-bar|sideways', 'command-bar|edge',
  'site-master|sideways', 'site-master|edge', 'site-tab-documents|sideways', 'site-tab-documents|edge', 'site-tab-snags|sideways', 'site-tab-snags|edge',
]);
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const ALL_LOOKS = ['en-light', 'en-dark', 'ar-light', 'ar-dark'];
const ALL_WIDTHS = [1440, 390];
const FULL = !!process.env.VISUAL_FULL;
const pick = (env: string | undefined, all: string[]) => (env ? env.split(',').map((x) => x.trim()).filter(Boolean) : all);
const COMBOS: Array<[string, number]> = FULL || process.env.VISUAL_LOOKS || process.env.VISUAL_WIDTHS
  ? pick(process.env.VISUAL_LOOKS, ALL_LOOKS).flatMap((l) => pick(process.env.VISUAL_WIDTHS, ALL_WIDTHS.map(String)).map((w) => [l, Number(w)] as [string, number]))
  : [['en-light', 1440], ['ar-dark', 390]];

async function axe(page: Page, name: string, screen: string): Promise<Finding[]> {
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return res.violations
    .filter((v) => (v.impact === 'serious' || v.impact === 'critical') && !KNOWN.has(v.id))
    .map((v) => ({ key: `${screen}|${v.id}`, msg: `[${name}] ${v.impact} ${v.id} x${v.nodes.length}: ${v.help} -> ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}` }));
}

/** Pixels the page is wider than the screen. Polled for a moment, because a late-rendering header can settle after the first look. */
async function overflow(page: Page): Promise<number> {
  const read = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  let last = await read();
  for (let i = 0; i < 6 && last > 1; i++) { await page.waitForTimeout(500); last = await read(); }
  return last;
}

/** Visible elements that reach past the screen edge and are not clipped by a scrolling or clipping parent (a clipped command bar in RTL, a button off the edge). */
async function pastEdge(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || (r.right <= vw + 1 && r.left >= -1)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.position === 'absolute' && cs.clip !== 'auto') continue;
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a);
        if (o.overflowX !== 'visible') { clipped = true; break; }
      }
      if (clipped) continue;
      const id = el.getAttribute('data-testid');
      out.push(`${el.tagName.toLowerCase()}${id ? `[${id}]` : el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''} ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`);
      if (out.length >= 4) break;
    }
    return out;
  });
}

/** The site map is drawn after a lazy chunk and the fonts load; wait for its canvas so the image shows the map and not an empty panel. */
async function mapDrawn(page: Page) {
  await page.locator('[data-testid="map-chart"] canvas').first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1200); // the marks fade in
}

for (const [look, width] of COMBOS) {
  const [locale, theme] = look.split('-') as [string, string];
  test(`screen gate ${look} ${width}px`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); localStorage.setItem('pmis.settingsPreview', 'off'); }, [locale, theme]);
    await login(page, 'pm');
    await page.getByTestId('my-work-count-do_now').waitFor();

    const problems: string[] = [];
    const known: string[] = [];
    const add = (f: Finding) => (KNOWN_FINDINGS.has(f.key) ? known : problems).push(f.msg);
    let n = 0;
    const check = async (screen: string) => {
      n += 1;
      const name = `${look} ${width}px ${screen}`;
      await page.waitForTimeout(500);
      for (const f of await axe(page, name, screen)) add(f);
      const past = await pastEdge(page);
      if (past.length) add({ key: `${screen}|edge`, msg: `[${name}] reaches past the screen edge: ${past.join('; ')}` });
      if (width <= 400) {
        const over = await overflow(page);
        if (over > 1) add({ key: `${screen}|sideways`, msg: `[${name}] page scrolls sideways by ${over}px` });
      }
      const file = `${look}-${width}-${String(n).padStart(2, '0')}-${screen}.png`;
      if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(path.resolve(process.env.SHOTS_DIR), file) });
      if (process.env.VISUAL_COMPARE) await expect(page).toHaveScreenshot(file, { maxDiffPixelRatio: 0.01, animations: 'disabled' });
    };

    await check('home');
    await page.goto('/dashboard'); await page.getByTestId('page-dashboard').waitFor(); await mapDrawn(page); await check('dashboard');
    await page.goto('/sites'); await page.getByTestId('site-row-BG105').waitFor(); await check('sites-list');
    await page.getByTestId('site-row-BG105').click(); await page.locator('[data-task]').first().waitFor(); await check('site-master');
    for (const tab of ['documents', 'snags']) { await page.getByTestId(`site-section-${tab}`).click(); await check(`site-tab-${tab}`); }
    await page.goto('/registers/procurement'); await page.waitForLoadState('networkidle'); await check('register-procurement');
    await page.goto('/admin/settings'); await check('settings');
    await page.goto('/dashboard'); await page.getByTestId('page-dashboard').waitFor();
    await page.keyboard.press('Control+k'); await check('command-bar');

    if (known.length) console.log(`screen gate known findings (${look} ${width}px):\n${known.join('\n')}`);
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
