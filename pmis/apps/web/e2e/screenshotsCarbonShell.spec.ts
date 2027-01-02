import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

// Carbon shell visual verification (Master 8433-8438, carrier #3984).
// Run with: SHOTS=1 npx playwright test e2e/screenshotsCarbonShell.spec.ts
// Matrix: the seven colour/identity profiles (Carbon included) x Arabic/English x light/dark.
// Each profile captures the shell with favourites, the grouped Settings sidebar and
// Settings > Identity & themes. Presentation only: routes, rights, values, status
// colours, sidebar/top positions, favourites order and IBM Plex Sans Arabic RTL are unchanged.
const OUT = process.env.SHOTS_OUT ?? path.resolve('../../design/screens/carbon-shell');
test.skip(!process.env.SHOTS, 'screenshots are generated on demand');

const BRANDS = ['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon'] as const;

async function paint(page: Page, locale: string, theme: string, brand: string) {
  await page.evaluate(([l, t, b]) => {
    localStorage.setItem('workspace.locale', l);
    localStorage.setItem('workspace.theme', t);
    localStorage.setItem('workspace.brand', b);
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    if (b === 'current') document.documentElement.removeAttribute('data-brand');
    else document.documentElement.setAttribute('data-brand', b);
  }, [locale, theme, brand]);
  await page.waitForTimeout(400);
}

for (const brand of BRANDS) {
  for (const locale of ['en', 'ar'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      test(`carbon shell ${brand} ${locale} ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.addInitScript(([l, t, b]) => {
          localStorage.setItem('workspace.locale', l);
          localStorage.setItem('workspace.theme', t);
          localStorage.setItem('workspace.brand', b);
        }, [locale, theme, brand]);
        await login(page, 'pm');
        await expect(page.getByTestId('sidebar')).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId('topbar')).toBeVisible();
        // A favourite, so the Favourites section is in the picture; pinning is the
        // existing personal-sidebar behaviour and changes no permission or data.
        const pin = page.getByTestId('nav-pin-approvals');
        if (await pin.count()) {
          if ((await pin.getAttribute('aria-pressed')) !== 'true') await pin.click();
          await expect(page.getByTestId('nav-favourites')).toBeVisible();
        }
        await paint(page, locale, theme, brand);
        await page.screenshot({ path: `${OUT}/${brand}-shell-${locale}-${theme}.png` });

        await page.goto('/admin/settings');
        await expect(page.getByTestId('settings-aside')).toBeVisible({ timeout: 15000 });
        for (const g of ['core', 'experience', 'administration', 'pmo']) {
          await expect(page.getByTestId(`settings-group-${g}`)).toBeVisible();
        }
        await paint(page, locale, theme, brand);
        await page.screenshot({ path: `${OUT}/${brand}-settings-grouped-${locale}-${theme}.png` });

        await page.goto('/admin/settings/identity');
        await expect(page.getByTestId('page-identity-settings')).toBeVisible({ timeout: 15000 });
        await paint(page, locale, theme, brand);
        await page.screenshot({ path: `${OUT}/${brand}-identity-${locale}-${theme}.png` });
      });
    }
  }
}
