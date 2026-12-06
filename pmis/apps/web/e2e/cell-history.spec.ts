import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';

// R3-37: the cell history popover in the register tables and the Task grid, behind the per-person
// "Cell history in tables" switch (off by default). EN and AR. The switch lives in
// Settings > Screens > Interface > "On this device"; here it is set straight into localStorage.
const SITE = '/sites/50000000-0000-4000-8000-000000000001';

for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`cell history button (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => {
      localStorage.setItem('pmis.locale', l);
      localStorage.setItem('pmis.site.layout', '"list"');
      localStorage.setItem('pmis.extra.cell_history', 'true');
    }, c.locale);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');

    // A record to read: create one so the run never depends on earlier specs.
    const pr = `PR-HIST-${Date.now() % 1000000}`;
    await page.getByTestId('nav-procurement').click();
    await expect(page.getByTestId('page-register-procurement')).toBeVisible();
    await page.getByTestId('register-new').click();
    await page.getByTestId('reg-site-search').fill('TR101');
    await page.getByTestId('reg-site-opt-TR101').click();
    await page.getByTestId('reg-field-scope').selectOption('CW');
    await page.getByTestId('reg-field-delivery').selectOption('Outsourced');
    await page.getByTestId('reg-field-order_status').fill('Open');
    await page.getByTestId('reg-field-pr_no').fill(pr);
    await page.getByTestId('reg-submit').click();
    await expect(page.getByTestId('register-drawer-body')).toHaveAttribute('data-state', 'in_approval');
    await page.getByTestId('reg-close').click();
    await page.getByTestId('register-search').fill(pr);
    const row = page.locator('[data-testid^="reg-row-"]').first();
    await expect(row).toBeVisible();
    // The button reveals on hover/focus; it opens the same popover the record form shows.
    const hist = row.getByTestId('field-history-pr_no');
    await expect(hist).toHaveCount(1);
    await row.hover();
    await hist.click();
    const pop = page.getByTestId('field-history-popover');
    await expect(pop).toBeVisible();
    await pop.screenshot({ path: `test-results/cell-history-popover-${c.locale}.png` });
    await page.keyboard.press('Escape');

    // Task grid: plan and actual date cells carry the same button.
    await page.goto(SITE);
    const taskRow = page.locator('[data-task="A1"]');
    await expect(taskRow).toBeVisible();
    await expect(taskRow.getByTestId('field-history-planned_date')).toHaveCount(1);
    await expect(taskRow.getByTestId('field-history-actual_date')).toHaveCount(1);
    await page.screenshot({ path: `test-results/cell-history-${c.locale}.png` });
  });
}

test('cell history stays hidden while the switch is off', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('pmis.site.layout', '"list"'); });
  await login(page, 'pm');
  await answerAnnouncements(page, 'agree');
  await page.goto(SITE);
  const taskRow = page.locator('[data-task="A1"]');
  await expect(taskRow).toBeVisible();
  await expect(taskRow.locator('[data-testid$="-plan"]')).toBeVisible();
  await expect(page.getByTestId('field-history-planned_date')).toHaveCount(0);
});
