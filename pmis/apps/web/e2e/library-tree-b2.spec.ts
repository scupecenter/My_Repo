import { expect, test } from '@playwright/test';
import { login } from './helpers';

// L-Tree batch 2 (spec docs/plans/specs/library-tree-view.md): the side tree on Library > Forms (stream > form; a stream is an
// Archive group, a form belongs to the stream of the document type it produces) and on the site's Documents tab (document type >
// status). Each sets the filters the page already has; All clears. Synthetic mock data only.
for (const locale of ['en', 'ar'] as const) {
  test(`L-Tree: the forms side tree picks a stream or a form (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/library/forms');
    await expect(page.getByTestId('lib-form-SSR')).toBeVisible();
    // the stream keeps its forms (the seeded form produces an A2, a Design & Acquisition document)
    await page.getByTestId('forms-tree-node-g:DESIGN_ACQ').click();
    await expect(page.getByTestId('forms-tree-node-f:html:f0000000-0000-4000-8000-000000000001')).toBeVisible();
    await expect(page).toHaveURL(/stream=DESIGN_ACQ/);
    await expect(page.getByTestId('lib-form-SSR')).toBeVisible();
    // the form node picks the one form
    await page.getByTestId('forms-tree-node-f:html:f0000000-0000-4000-8000-000000000001').click();
    await expect(page).toHaveURL(/f=html/);
    await expect(page.getByTestId('lib-form-SSR')).toBeVisible();
    // All clears both
    await page.getByTestId('forms-tree-all').click();
    await expect(page).not.toHaveURL(/stream=|f=html/);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });

  test(`L-Tree: the site documents side tree narrows by document type (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/sites/50000000-0000-4000-8000-000000000004?tab=documents'); // a completed site: several document types
    const rows = page.locator('[data-testid^="doc-row-"]');
    await expect(rows.first()).toBeVisible();
    const before = await rows.count();
    expect(before).toBeGreaterThan(1);
    // document type > status, with counts
    await expect(page.getByTestId('site-docs-tree-node-d:A1')).toBeVisible();
    await page.getByTestId('site-docs-tree-node-d:A1').click();
    await expect(page.getByTestId('site-docs-tree-node-t:A1:approved')).toBeVisible();
    await expect.poll(() => rows.count()).toBeLessThan(before);
    // the status node narrows the same way, All clears
    await page.getByTestId('site-docs-tree-node-t:A1:approved').click();
    await expect.poll(() => rows.count()).toBe(1);
    await page.getByTestId('site-docs-tree-all').click();
    await expect.poll(() => rows.count()).toBe(before);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
