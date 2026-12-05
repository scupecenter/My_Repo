import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';

// Favourite UI profile (migration 0881): save a named profile, make it the favourite, delete it. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`UI profile: save, favourite, delete (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'engineer');
    await answerAnnouncements(page, 'agree');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-profiles')).toBeVisible();
    const name = `Profile ${c.locale} ${c.w}`;
    await page.getByTestId('uiprof-name').fill(name);
    await page.getByTestId('uiprof-fav').check();
    await page.getByTestId('uiprof-save').click();
    await expect(page.getByTestId(`uiprof-${name}`)).toBeVisible();
    await expect(page.getByTestId(`uiprof-favourite-${name}`)).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: `test-results/ui-profiles-${c.locale}-${c.w}.png` });
    await page.getByTestId(`uiprof-delete-${name}`).click();
    await expect(page.getByTestId(`uiprof-${name}`)).toHaveCount(0);
  });
}
