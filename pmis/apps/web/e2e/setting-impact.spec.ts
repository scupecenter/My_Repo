import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SL-7: the confirm step of the idle-task alert shows what the new value would change; closing it saves nothing. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`setting impact preview: idle-task alert (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/workflow/idle');
    await expect(page.getByTestId('page-idle')).toBeVisible();
    const days = page.getByTestId('idle-days');
    const was = await days.inputValue();
    await days.fill(was === '5' ? '6' : '5');
    await page.getByTestId('idle-save').click();
    await expect(page.getByTestId('idle-dialog')).toBeVisible();
    await expect(page.getByTestId('impact-idle')).toBeVisible();
    await page.screenshot({ path: `test-results/setting-impact-${c.locale}.png` });
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.getByTestId('idle-days')).toHaveValue(was);
  });
}
