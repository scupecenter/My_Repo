import { expect, test } from '@playwright/test';
import { login } from './helpers';

// L-Tree batch 1c (migration 1371, contract 0.15.1371): Settings > Screens > Interface switches the Library side tree per
// screen (ui.features, section tree; default on). Off: the Archive list shows no tree. Back on at the end so nothing stays changed.
for (const locale of ['en', 'ar'] as const) {
  test(`L-Tree: the Settings > Screens switch turns the archive tree off and on (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    const setTree = async (on: boolean) => {
      await page.goto('/admin/settings/screens/interface');
      await expect(page.getByTestId('page-utree')).toBeVisible();
      const box = page.getByTestId('utree-archive');
      if (await box.isChecked() !== on) {
        await box.click();
        await page.getByTestId('utree-save').click();
        const dlg = page.getByTestId('utree-dialog');
        await dlg.getByRole('textbox').fill('e2e tree switch');
        await dlg.getByRole('button', { name: /save|confirm|submit|حفظ/i }).click();
        await expect(dlg).toBeHidden();
      }
    };
    await setTree(false);
    await page.goto('/library/archive/A1');
    await expect(page.getByTestId('lib-archive-count')).toBeVisible();
    await expect(page.locator('[data-testid="lib-tree"]')).toHaveCount(0);
    await setTree(true);
    await page.goto('/library/archive/A1');
    await expect(page.getByTestId('lib-tree')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
