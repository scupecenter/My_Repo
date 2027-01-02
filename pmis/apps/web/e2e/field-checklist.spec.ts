import { expect, test } from '@playwright/test';
import { login, saveSettingsBar, stepUp } from './helpers';
import { pickSelect } from './select';

// N-075: a visit checklist form with a photo per item. An admin adds a form with a check item whose photo is required; a field user ticks it, takes the photo and queues the form. EN, AR, 390px phone.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`visit checklist with a photo per item (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/field-mode');
    const on = page.getByTestId('fps-enabled');
    await on.waitFor();
    if (!(await on.isChecked())) await on.check({ force: true });
    // the page's own Save (fps-save, data-sui-save) is hidden by the unified
    // settings save bar (settingsUi.css); save through the bar, like field-forms
    await saveSettingsBar(page, 'Visit checklists');
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.evaluate(() => { history.pushState({}, '', '/admin/settings/screens/field-forms'); dispatchEvent(new PopStateEvent('popstate')); });
    await page.getByTestId('ffset-form-add').click();
    await page.getByTestId('ffset-form-0-code').fill('visit');
    await page.getByTestId('ffset-form-0-en').fill('Site visit');
    await page.getByTestId('ffset-form-0-ar').fill('زيارة موقع');
    await page.getByTestId('ffset-form-0-field-add').click();
    await page.getByTestId('ffset-field-0-0-key').fill('fence');
    await page.getByTestId('ffset-field-0-0-en').fill('Fence intact');
    await page.getByTestId('ffset-field-0-0-ar').fill('السياج سليم');
    await pickSelect(page, page.getByTestId('ffset-field-0-0-type'), 'check');
    await pickSelect(page, page.getByTestId('ffset-field-0-0-photo'), 'required');
    await page.getByTestId('ffset-save').click();
    await page.getByTestId('ffset-dialog-reason').fill('Visit checklist');
    await page.getByTestId('ffset-dialog-submit').click();
    await stepUp(page);
    // the save is done when the dialog is gone and the form is clean (the first toast may still be showing)
    await expect(page.getByTestId('ffset-dialog-submit')).toHaveCount(0);
    await expect(page.getByTestId('ffset-save')).toBeDisabled();
    await page.evaluate(() => { history.pushState({}, '', '/field'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.getByTestId('page-field')).toBeVisible();
    await page.getByTestId('field-tab-snags').click(); // the site picker lives in the Snags tab of the Field screen
    const site = page.getByTestId('field-site');
    await site.waitFor();
    await pickSelect(page, site, { index: 1 });
    await page.getByTestId('field-tab-forms').click();
    await pickSelect(page, page.getByTestId('field-form-kind'), 'visit');
    await page.getByTestId('ff-fence').check({ force: true });
    await page.getByTestId('field-form-queue').click();
    await expect(page.getByTestId('ffe-fence')).toBeVisible();
    await page.getByTestId('ffp-fence').setInputFiles({ name: 'fence.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByTestId('ffi-fence')).toBeVisible();
    await page.screenshot({ path: `test-results/field-checklist-${c.locale}-${c.w}.png` });
    await page.getByTestId('field-form-queue').click();
    await expect(page.getByTestId('field-form-sent').first()).toBeVisible();
  });
}
