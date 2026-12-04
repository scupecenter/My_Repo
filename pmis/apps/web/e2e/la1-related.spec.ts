import { expect, test } from '@playwright/test';
import { login } from './helpers';

// L-A1 batch 2: the Related records panel in the two places that had no path to it - the Library Archive rows (a Related button that
// reads only when opened) and the Approvals detail (inline). The mocks have no /entities route, so the spec answers it itself.
const groups = { groups: [{ group: 'task', register_key: null, count: 1, truncated: false, items: [{ id: 't1', title: 'A1 Survey', state: 'open', href: '/sites/s1?task=t1' }] }] };

for (const locale of ['en', 'ar'] as const) {
  test(`L-A1: Library Archive row opens the related records dialog (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await page.route('**/entities/document/*/related', (route) => route.fulfill({ json: groups }));
    await login(page, 'pm');
    await page.goto('/library/archive/A1');
    await page.getByTestId('lib-row-related-S:7c1b0000-0000-4000-8000-000000000001').click();
    const dlg = page.getByTestId('lib-row-related-S:7c1b0000-0000-4000-8000-000000000001-dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId('entity-related-group-task')).toContainText('A1 Survey');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });

  test(`L-A1: the Approvals detail shows the task's related records inline (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await page.route('**/entities/task/*/related', (route) => route.fulfill({ json: groups }));
    await login(page, 'pm');
    await page.goto('/approvals');
    await page.getByTestId(/^approval-open-/).first().click();
    await expect(page.getByTestId('entity-related-task')).toContainText('A1 Survey');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
