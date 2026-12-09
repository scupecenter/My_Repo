import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Who is working b3 (0.15.4835): Settings > Screens > Interface switches the register presence stack (ui.features, section presence;
// default on). Off: the roster avatars disappear from the register. Back on at the end so nothing stays changed.
for (const locale of ['en', 'ar'] as const) {
  test(`Who is working: the Settings > Screens switch turns the register avatars off and on (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    const id = await page.evaluate(async () => {
      const r = await fetch('/api/v1/registers/procurement/records?limit=1');
      const j = (await r.json()) as { items: { id: string }[] };
      return j.items[0]!.id;
    });
    await page.evaluate(async (rid) => {
      await fetch('/api/v1/__mock/presence-seed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'record', entity_id: rid, name: 'Demo User 02', register: 'procurement', record_label: 'PR-E2E-0001' }) });
    }, id);
    const setPresence = async (on: boolean) => {
      await page.goto('/admin/settings/screens/interface');
      await expect(page.getByTestId('page-upresence')).toBeVisible();
      const box = page.getByTestId('upresence-registers');
      if (await box.isChecked() !== on) {
        await box.click();
        await page.getByTestId('upresence-save').click();
        const dlg = page.getByTestId('upresence-dialog');
        await dlg.getByRole('textbox').fill('e2e presence switch');
        await dlg.getByRole('button', { name: /save|confirm|submit|حفظ/i }).click();
        await expect(dlg).toBeHidden();
      }
    };
    await page.goto('/registers/procurement');
    await expect(page.getByTestId('presence-avatar-__other')).toBeVisible();
    await setPresence(false);
    await page.goto('/registers/procurement');
    await expect(page.getByTestId('saved-views')).toBeVisible();
    await expect(page.locator('[data-testid="register-presence"]')).toHaveCount(0);
    await setPresence(true);
    await page.goto('/registers/procurement');
    await expect(page.getByTestId('presence-avatar-__other')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  });
}
