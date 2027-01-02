import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers';

/**
 * Unified visual check of the owned design system (white-label + the two surfaces):
 * Arabic RTL and English LTR, dark and light, phone (390) and desktop (1440), on the Dashboard
 * (executive surface), a register and Settings > Client Setup > Branding (operational surface).
 * Hard checks per screen: html lang/dir, the painted theme, the surface stamped on <main>, the
 * surface token character (executive corners softer than operational, operational rows denser),
 * and no horizontal page scroll. Every screen is also saved as a screenshot under
 * test-results/whitelabel-visual/ as the visual evidence of the run.
 */
const SCREENS = [
  { name: 'dashboard', path: '/dashboard', surface: 'executive', ready: 'page-dashboard' },
  { name: 'register', path: '/registers/procurement', surface: 'operational', ready: null },
  { name: 'settings-branding', path: '/admin/settings/client-setup/branding', surface: 'operational', ready: 'client-branding' },
] as const;

async function token(page: Page, name: string): Promise<number> {
  const v = await page.evaluate((n) => {
    const main = document.querySelector('[data-testid="main-content"]');
    return main ? getComputedStyle(main).getPropertyValue(n) : '';
  }, name);
  return parseFloat(v);
}

for (const locale of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1440, 390] as const) {
      test(`white-label visual ${locale} ${theme} ${width}px`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        await page.addInitScript(([l, t]) => {
          localStorage.setItem('workspace.locale', l);
          localStorage.setItem('workspace.theme', t);
          localStorage.setItem('workspace.settingsPreview', 'off');
        }, [locale, theme]);
        await login(page, 'pm');

        const radius: Record<string, number> = {};
        const rowH: Record<string, number> = {};
        for (const screen of SCREENS) {
          await page.goto(screen.path);
          if (screen.ready) await page.getByTestId(screen.ready).waitFor({ timeout: 30_000 });
          else await page.waitForLoadState('networkidle');
          await page.waitForTimeout(500);

          const html = page.locator('html');
          await expect(html).toHaveAttribute('lang', locale);
          await expect(html).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
          if (theme === 'dark') await expect(html).toHaveAttribute('data-theme', 'dark');
          else await expect(html).not.toHaveAttribute('data-theme', 'dark');
          await expect(page.getByTestId('main-content')).toHaveAttribute('data-surface', screen.surface);

          radius[screen.name] = await token(page, '--radius-6');
          rowH[screen.name] = await token(page, '--ui-row-h');
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow, `${screen.name} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);

          await page.screenshot({ path: `test-results/whitelabel-visual/${locale}-${theme}-${width}-${screen.name}.png` });
        }

        // One token set, two characters: executive corners softer, operational rows denser.
        expect(radius.dashboard).toBeGreaterThan(radius.register!);
        expect(radius.dashboard).toBeGreaterThan(radius['settings-branding']!);
        expect(rowH.register).toBeLessThan(rowH.dashboard!);
        expect(rowH['settings-branding']).toBeLessThan(rowH.dashboard!);
      });
    }
  }
}
