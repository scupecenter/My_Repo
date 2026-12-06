import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// GAP2-10: Settings > Workflow > Fields. An admin manages the custom fields of tasks, milestones and gates: add a field with a list,
// deactivate it and reactivate it, each write with a reason and the step-up. EN, AR, 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`fields settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/workflow/fields');
    await expect(page.getByTestId('fs-row-crew_size')).toBeVisible();
    await page.getByTestId('fs-entity-gate').click();
    await expect(page.getByTestId('fs-row-permit_no')).toBeVisible();
    await page.getByTestId('fs-entity-task').click();
    // add a field
    await page.getByTestId('fs-add').click();
    await page.getByTestId('fs-code').fill('paint_color');
    await page.getByTestId('fs-label-en').fill('Paint color');
    await page.getByTestId('fs-label-ar').fill('لون الطلاء');
    await page.getByTestId('fs-type').selectOption('list');
    await page.getByTestId('fs-lv-add').click();
    await page.getByTestId('fs-lv-0-value').fill('red');
    await page.getByTestId('fs-lv-0-en').fill('Red');
    await page.getByTestId('fs-flag-templates').check();
    await page.getByTestId('fs-dialog-reason').fill('New paint field');
    await page.getByTestId('fs-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('fs-row-paint_color')).toBeVisible();
    await expect(page.getByTestId('fs-flag-tpl-paint_color')).toBeVisible();
    // deactivate it, then bring it back
    await page.getByTestId('fs-deactivate-paint_color').click();
    await page.getByTestId('fs-toggle-dialog-reason').fill('Not used now');
    await page.getByTestId('fs-toggle-dialog-submit').click();
    await expect(page.getByTestId('fs-row-paint_color')).toHaveCount(0);
    await page.getByTestId('fs-show-inactive').check();
    await expect(page.getByTestId('fs-inactive-paint_color')).toBeVisible();
    await page.getByTestId('fs-reactivate-paint_color').click();
    await page.getByTestId('fs-toggle-dialog-reason').fill('Needed again');
    await page.getByTestId('fs-toggle-dialog-submit').click();
    await expect(page.getByTestId('fs-inactive-paint_color')).toHaveCount(0);
    await page.screenshot({ path: `test-results/fields-settings-${c.locale}-${c.w}.png` });
  });
}
