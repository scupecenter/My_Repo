import { expect, test } from '@playwright/test';
import { login } from './helpers';
import { pickSelect } from './select';

// Company document expiry rule (automation item 1), against the mock layer: EN/light and AR/dark. The kind is offered in the alert rules
// form with a document type and days (empty: the lead days of the type), and a create goes through the reason dialog.
for (const c of [{ locale: 'en', theme: 'light' }, { locale: 'ar', theme: 'dark' }] as const) {
  test(`company document expiry rule: form and create (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/admin/settings/alerts/rules');
    await page.getByTestId('ar-new').click();
    await expect(page.getByTestId('ar-form')).toBeVisible();
    await page.getByTestId('ar-code').fill('company-doc-expiry');
    await pickSelect(page, page.getByTestId('ar-kind'), 'company_doc_expiry');
    await expect(page.getByTestId('ar-type-code')).toHaveValue('');
    await expect(page.getByTestId('ar-days')).toHaveValue('');
    await page.getByTestId('ar-type-code').fill('insurance');
    await page.getByTestId('ar-title_en').fill('Company document: {{company}}');
    await page.getByTestId('ar-title_ar').fill('وثيقة شركة: {{company}}');
    await page.getByTestId('ar-body_en').fill('{{type}} expires on {{date}}.');
    await page.getByTestId('ar-body_ar').fill('{{type}} تنتهي في {{date}}.');
    await page.getByTestId('page-alert-rules').screenshot({ path: `test-results/cde-1-form-${c.locale}.png` });
    await page.getByTestId('ar-save').click();
    await page.getByTestId('ar-dialog-reason').fill('Watch company documents');
    await page.getByTestId('ar-dialog-submit').click();
    await expect(page.getByTestId('ar-row-company-doc-expiry')).toBeVisible();
  });
}
