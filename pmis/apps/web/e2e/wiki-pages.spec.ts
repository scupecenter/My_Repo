import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-096 / C-098: Pages. A writer creates a page, finds it by search, edits it (history appears) and hides it (kept, not deleted). EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`pages wiki: create, search, edit, hide (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/library/pages');
    await expect(page.getByTestId('page-wiki')).toBeVisible();
    const title = `E2E SOP ${c.locale} ${Date.now()}`;
    await page.getByTestId('wiki-new').click();
    await page.getByTestId('wiki-title').fill(title);
    await page.getByTestId('wiki-text').fill('# Safety\n- harness\nWear it.');
    await page.getByTestId('wiki-submit').click();
    await expect(page.getByTestId('wiki-page-title')).toHaveText(title);
    await expect(page.getByTestId('wiki-body').getByRole('heading')).toBeVisible();
    await page.screenshot({ path: `test-results/wiki-pages-${c.locale}.png` });
    await page.getByTestId('wiki-edit').click();
    await page.getByTestId('wiki-text').fill('# Safety\n- harness\n- helmet');
    await page.getByTestId('wiki-submit').click();
    await expect(page.getByTestId('wiki-history')).toBeVisible();
    await page.getByTestId('wiki-search').fill('helmet');
    await expect(page.getByTestId('wiki-list').getByText(title)).toBeVisible();
    page.once('dialog', (d) => void d.accept());
    await page.getByTestId('wiki-hide').click();
    await expect(page.getByTestId('wiki-page')).toHaveCount(0);
    await expect(page.getByTestId('wiki-list').getByText(title)).toHaveCount(0);
  });
}
