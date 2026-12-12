import { expect, test } from '@playwright/test';
import { login } from './helpers';

// FT-08 wiki: a writer creates a page, edits it (the earlier text appears under History), finds it by search and hides it
// (kept, not deleted); the list can be limited to the pages about one site. EN and AR. Synthetic data of the mocks only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`wiki: create, edit, search, filter by site, hide (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/wiki');
    const title = `E2E SOP ${c.locale} ${Date.now()}`;
    await page.getByTestId('wiki-new').click();
    await page.getByTestId('wiki-team').fill('HSE');
    await page.getByTestId('wiki-title').fill(title);
    await page.getByTestId('wiki-editor-block-0').locator('textarea').fill('Wear the harness.');
    await page.getByTestId('wiki-save').click();
    await expect(page.getByTestId('wiki-page')).toContainText(title);
    await page.screenshot({ path: `test-results/wiki-${c.locale}.png` });
    await page.getByTestId('wiki-edit').click();
    await page.getByTestId('wiki-title').fill(`${title} v2`);
    await page.getByTestId('wiki-save').click();
    await expect(page.getByTestId('wiki-history')).toBeVisible();
    await page.getByTestId('wiki-search').fill('harness');
    await expect(page.getByTestId('wiki-list').getByText(`${title} v2`)).toBeVisible();
    await page.getByTestId('wiki-search').fill('');
    // the list limited to one site: a page about no site is not listed
    await page.getByTestId('reg-site-search').fill('MI102');
    await page.getByTestId('reg-site-opt-MI102').click();
    await expect(page.getByTestId('wiki-filter-site')).toContainText('MI102');
    await expect(page.getByTestId('wiki-list').getByText(`${title} v2`)).toHaveCount(0);
    await page.getByTestId('wiki-filter-clear').click();
    await expect(page.getByTestId('wiki-filter-site')).toHaveCount(0);
    page.once('dialog', (d) => void d.accept());
    await page.getByTestId('wiki-hide').click();
    await page.getByTestId('wiki-search').fill(title);
    await expect(page.getByTestId('wiki-list').getByText(title)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');
  });
}
