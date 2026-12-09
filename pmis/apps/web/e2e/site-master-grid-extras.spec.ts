import { expect, test } from '@playwright/test';
import { login } from './helpers';

// F18.5-7 (9529): the grid toolbar carries the undo/redo of the session's edits; nothing to undo before the first edit.
test('site master grid: undo/redo buttons of the session edits (9529)', async ({ page }) => {
  await login(page, 'pm');
  await page.goto('/sites?section=master&layout=grid');
  await expect(page.getByTestId('site-master-grid')).toBeVisible();
  await expect(page.getByTestId('site-master-undo')).toBeVisible();
  await expect(page.getByTestId('site-master-undo')).toBeDisabled();
  await expect(page.getByTestId('site-master-redo')).toBeVisible();
  await expect(page.getByTestId('site-master-redo')).toBeDisabled();
});
