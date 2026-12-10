import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-062 (migration 1049): resolve a comment thread on a task, see it collapsed with who and when, filter to the open threads, reopen it. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: resolve, collapse, open-only filter and reopen`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await expect(page.getByTestId('page-my-work')).toBeVisible();
    await page.goto('/inbox?task=10000000-0000-4000-8000-000000000001');
    await expect(page.getByTestId('task-drawer-body')).toBeVisible();
    await page.getByRole('tab', { name: locale === 'ar' ? 'التعليقات' : 'Comments' }).click();
    await page.getByTestId('comment-input').fill(locale === 'ar' ? 'نقطة للإغلاق' : 'point to close');
    await page.getByTestId('comment-send').click();
    const last = page.getByTestId('comment-list').locator('li').last();
    const cid = (await last.locator('[data-testid^="comment-actions-"]').getAttribute('data-testid'))!.replace('comment-actions-', '');
    await page.getByTestId(`comment-resolve-${cid}`).click();
    await expect(page.getByTestId(`comment-resolved-${cid}`)).toBeVisible();
    await page.getByTestId('comment-open-only').click();
    await expect(page.getByTestId(`comment-${cid}`)).toHaveCount(0);
    await expect(page.getByTestId(`comment-collapsed-${cid}`)).toHaveCount(0);
    await page.getByTestId('comment-open-only').click();
    await expect(page.getByTestId(`comment-${cid}`)).toBeVisible();
    await page.getByTestId(`comment-reopen-${cid}`).click();
    await expect(page.getByTestId(`comment-resolve-${cid}`)).toBeVisible();
  });
}
