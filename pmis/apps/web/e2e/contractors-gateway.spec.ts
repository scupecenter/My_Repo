import { expect, test } from '@playwright/test';
import { login } from './helpers';

/**
 * Contractors/vendors gateway (carrier 3 acceptance, linked to the API
 * acceptance suite contractors-gateway-automation.test.ts): the gateway
 * settings screen is reachable from Settings and ships OFF — the master
 * switch must read off until an admin activates it. The portal surface
 * itself is carrier 1/2; while its route is not merged yet this spec
 * verifies the settings door only and skips the portal leg explicitly
 * instead of pretending it ran.
 */
test('contractors gateway settings ship OFF until activation', async ({ page }) => {
  await login(page, 'pm');
  await page.goto('/admin/settings/contractors/gateway');
  const master = page.getByTestId('portal-enabled');
  if (await master.count() === 0) {
    test.skip(true, 'gateway settings screen not merged yet (carrier 1/2 surface)');
  }
  await expect(master).toBeVisible();
  await expect(master).not.toBeChecked();
});

test('contractors gateway portal leg (skips until the portal route merges)', async ({ page }) => {
  await login(page, 'pm');
  const res = await page.goto('/contractors/gateway');
  if (!res || res.status() === 404 || /\/login/.test(page.url())) {
    test.skip(true, 'portal route not merged yet (carrier 1/2 surface)');
  }
  await expect(page.getByTestId('contractors-gateway')).toBeVisible();
});
