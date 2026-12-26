import { expect, test } from '@playwright/test';
import { login } from './helpers';

/**
 * Contractors/vendors gateway acceptance (carrier 3, linked to the API
 * acceptance suite contractors-gateway-automation.test.ts). The real
 * surfaces are carrier 1/2 in this same stack: the portal switches live
 * on Settings > Registers > Contractors (/admin/settings/registers/contractors), the external
 * gateway switch beside guest access (/admin/settings/security/guests), and the
 * one portal workspace at /portal, routed by the company binding only.
 * Everything ships OFF until a System Admin activates it, and a staff
 * account never sees the external workspace.
 */
test('contractors portal and external gateway settings ship OFF until activation', async ({ page }) => {
  await login(page, 'pm');
  await page.goto('/admin/settings/registers/contractors');
  const master = page.getByTestId('contractors-portal-set-enabled');
  await expect(master).toBeVisible();
  await expect(master).not.toBeChecked();
  await expect(page.getByTestId('contractors-portal-set-ipc_enabled')).not.toBeChecked();
  await expect(page.getByTestId('contractors-portal-set-rfi_enabled')).not.toBeChecked();
  await expect(page.getByTestId('contractors-portal-set-submittal_enabled')).not.toBeChecked();

  await page.goto('/admin/settings/security/guests');
  const gateway = page.getByTestId('external-enabled');
  await expect(gateway).toBeVisible();
  await expect(gateway).not.toBeChecked();
});

test('staff account does not enter the contractors/vendors workspace', async ({ page }) => {
  await login(page, 'pm');
  await page.goto('/portal');
  await expect(page.getByTestId('gate-loading')).toHaveCount(0);
  await expect(page.getByTestId('contractor-portal')).toHaveCount(0);
});
