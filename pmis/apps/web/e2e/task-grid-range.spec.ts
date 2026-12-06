import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-054 rollout: range copy, paste from Excel and fill-down on the site task grid (TaskGrid), behind the same Display option
// `rangeedit` as the Site Master grid. Behaviour is covered by src/components/TaskGrid.range.test.tsx; this spec checks the wiring on
// the real page in EN and AR: the option is in the grid's Layout panel, the grid body carries the range handlers, a paste writes
// through the one-cell save and the written/skipped note shows.
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { if (!localStorage.getItem('pmis.site.layout')) localStorage.setItem('pmis.site.layout', '"list"'); }); });

for (const c of [{ locale: 'en', note: /cells saved/ }, { locale: 'ar', note: /حُفظت/ }] as const) {
  test(`task grid range edit: option, paste and note (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'reviewer');
    await page.getByTestId('nav-sites').click();
    await expect(page.getByTestId('page-sites')).toBeVisible();
    await page.getByTestId('site-row-TR101').click();
    await expect(page.getByTestId('task-grid-toolbar')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');

    // the Display option is on by default and lives in the grid's Layout panel
    const body = page.getByTestId('task-grid-body');
    await expect(body).toHaveAttribute('data-range-edit', 'true');
    await page.getByTestId('site-layout').click();
    await expect(page.getByTestId('display-rangeedit')).toBeChecked();
    await page.getByTestId('display-rangeedit').uncheck();
    await expect(body).not.toHaveAttribute('data-range-edit', 'true');
    await page.getByTestId('display-rangeedit').check();
    await expect(body).toHaveAttribute('data-range-edit', 'true');
    await page.keyboard.press('Escape');

    // a single value pasted on the A1..A2 plan range fills it down through the one-cell save; the note reports written/skipped
    await page.locator('[data-task="A1"]').locator('[data-testid$="-plan"]').dispatchEvent('mousedown', { button: 0 });
    await page.locator('[data-task="A2"]').locator('[data-testid$="-plan"]').dispatchEvent('mousedown', { button: 0, shiftKey: true });
    await body.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', '2026-12-24');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.getByTestId('task-grid-range-note')).toContainText(c.note);
    await page.screenshot({ path: `test-results/task-grid-range-${c.locale}.png` });

    // narrow phone width: the toolbar wraps, the grid keeps working
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(body).toBeVisible();
    await page.screenshot({ path: `test-results/task-grid-range-390-${c.locale}.png` });
  });
}
