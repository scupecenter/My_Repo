import { expect, test } from '@playwright/test';
import { login } from './helpers';

// O&M workspace (999990): switcher, O&M dashboard inside the Dashboard
// engine, customer links, Site Hub QR and settings by permission.
test('O&M workspace: switcher, dashboard panel, Site Hub QR, settings', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'pm');
  await page.goto('/dashboard?workspace=om');
  await expect(page.getByTestId('workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('om-workspace-panel')).toBeVisible();
  for (const stage of ['IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP', 'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION']) {
    await expect(page.getByTestId(`om-stage-${stage}`)).toBeVisible();
  }
  await expect(page.getByTestId('om-ask-posture')).toContainText('can_execute=false');
  await expect(page.getByTestId('om-customer-link-portal')).toHaveAttribute('href', '/portal');
  await expect(page.getByTestId('om-settings-link')).toHaveAttribute('href', '/admin/settings/screens/om-workspace');

  await page.getByTestId('om-customer-link-site_hub').click();
  await expect(page.getByTestId('site-hub-table')).toBeVisible();
  await expect(page.locator('[data-testid^="site-qr-open-"]').first()).toBeVisible();

  await page.goto('/admin/settings/screens/om-workspace');
  await expect(page.getByTestId('om-workspace-settings')).toBeVisible();
  await expect(page.getByTestId('om-workspace-set-ask_can_execute')).toBeDisabled();
  await expect(page.getByTestId('om-workspace-set-ask_can_execute')).not.toBeChecked();
});
