import { expect, test } from '@playwright/test';
import { login } from './helpers';

// FR-4 step 4 (spec docs/plans/specs/fr4-state-model-kind-column.md §5): the screenshot pass of the state kinds on the main
// lists screen, EN and AR. The State colours card shows one row per kind with a live chip; a save (reason + If-Match) bumps the
// version; the values table draws each value as the shared StateChip with the tone classes of its kind.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`state kinds: colours card, override save and value chips (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/settings/lists');
    await expect(page.getByTestId('kind-colours')).toBeVisible();
    for (const k of ['open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral'])
      await expect(page.getByTestId(`kind-colours-row-${k}`)).toBeVisible();
    await page.getByTestId('kind-colours').screenshot({ path: `test-results/kind-colours-default-${c.locale}.png` });

    // an override saves with a reason and bumps the version
    const before = await page.getByTestId('kind-colours-version').innerText();
    await page.getByTestId('kind-colours-in-late').fill('#ff0000');
    await page.getByTestId('kind-colours-save').click();
    await page.getByTestId('kind-colours-dialog-reason').fill('Recolour the late kind');
    await page.getByTestId('kind-colours-dialog-submit').click();
    await expect(page.getByTestId('kind-colours-dialog')).toBeHidden();
    await expect(page.getByTestId('kind-colours-version')).not.toHaveText(before);
    await expect(page.getByTestId('kind-colours-in-late')).toHaveValue('#ff0000');
    await page.getByTestId('kind-colours').screenshot({ path: `test-results/kind-colours-override-${c.locale}.png` });

    // the values table draws each value through the shared StateChip with the tone of its kind
    await page.getByTestId('lists-row-ActionStatus').click();
    await expect(page.getByTestId('lists-kind-Open').locator('span').first()).toHaveClass(/bg-kopenBg text-kopenInk/);
    await expect(page.getByTestId('lists-kind-Done').locator('span').first()).toHaveClass(/bg-kdoneBg text-kdoneInk/);
    await expect(page.getByTestId('lists-kind-Cancelled').locator('span').first()).toHaveClass(/bg-kneutBg text-kneutInk/);
    await page.screenshot({ path: `test-results/lists-kinds-${c.locale}.png` });

    // the kind selector rides the value dialog
    await page.getByTestId('lists-value-edit-Open').click();
    await expect(page.getByTestId('lists-in-kind')).toHaveValue('open');
    await page.getByTestId('lists-dialog').getByRole('button', { name: /cancel|إلغاء/i }).click();
  });
}
