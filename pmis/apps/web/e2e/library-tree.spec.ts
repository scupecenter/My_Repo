import { expect, test } from '@playwright/test';
import { login } from './helpers';

// L-Tree batch 1 (spec docs/plans/specs/library-tree-view.md): the Archive list has a side tree (document type > region > site,
// from the data the page already has). A site node filters the list through its own parameter, a region node through the unified
// filter, All clears, the panel collapses (remembered), and the search inside the tree finds a node. Synthetic mock data only.
for (const locale of ['en', 'ar'] as const) {
  test(`L-Tree: the archive side tree filters the list (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/library/archive/A1');
    await expect(page.getByTestId('page-library-archive-list')).toBeVisible();
    // the tree: document types; the open one lists region > site
    await expect(page.getByTestId('lib-tree-node-d:A1')).toBeVisible();
    await expect(page.getByTestId('lib-tree-node-d:A2')).toBeVisible();
    const regions = page.locator('[data-testid^="lib-tree-node-r:"]');
    await expect(regions.first()).toBeVisible();
    await regions.first().click(); // opens the region and selects it
    const sites = page.locator('[data-testid^="lib-tree-node-s:"]');
    await expect(sites.first()).toBeVisible();
    // a site filters the list to its single document of this type
    await sites.first().click();
    await expect(page.getByTestId('lib-archive-count')).toHaveAttribute('data-filtered', '1');
    // All clears the filter
    await page.getByTestId('lib-tree-all').click();
    await expect(page.getByTestId('lib-archive-count')).toHaveAttribute('data-filtered', '8');
    // the search inside the tree
    await page.getByTestId('lib-tree-search').fill('MI1');
    await expect(page.locator('[data-testid^="lib-tree-node-s:"]').first()).toBeVisible();
    await page.getByTestId('lib-tree-search').fill('');
    // the panel collapses to a button and the choice is remembered
    await page.getByTestId('lib-tree-collapse').click();
    await expect(page.getByTestId('lib-tree')).toBeHidden();
    await page.reload();
    await expect(page.getByTestId('lib-tree')).toBeHidden();
    await page.getByTestId('lib-tree-expand').click();
    await expect(page.getByTestId('lib-tree')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
