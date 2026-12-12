import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';

// G3-3: range select + TSV copy + paste + fill-down on the register list view, with the G3-2 totals row beside it.
// EN, AR (RTL: Left/Right follow the reading direction), and a 390px phone. The selection is driven from the
// keyboard (arrows + Shift+arrows): a plain mouse click opens the record drawer, Shift+click extends the range.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`register range edit (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { localStorage.setItem('sham.locale', l); }, c.locale);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await page.goto('/registers/procurement');
    const rows = page.getByTestId('register-list').locator('> div[data-testid^="reg-row-"]');
    await expect(rows.first()).toBeVisible();
    if ((await rows.count()) < 2) return;
    const bar = page.getByTestId('register-range-bar');

    // the G3-2 totals row is there beside the range work
    const totals = page.getByTestId('register-totals');
    if (await totals.count()) await expect(totals).toBeVisible();

    // select two rows x two columns from the keyboard: ArrowDown anchors, Shift+arrows extend
    await rows.first().focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(c.locale === 'ar' ? /تم تحديد 4 خلية/ : /Selected 4 cells/);
    await expect(bar).toContainText(c.locale === 'ar' ? /الصفحة المحمّلة فقط/ : /loaded page only/);
    await expect(page.locator('[data-selected="true"]').first()).toBeVisible();

    // copy the range as TSV: tabs between cells, a line per row
    await page.keyboard.press('Control+C');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('\t');
    expect(copied).toContain('\n');

    // Escape clears the selection
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);

    // paste one value over two rows of the same column: the note reports what was saved and what was skipped
    await page.evaluate(() => navigator.clipboard.writeText('E2E'));
    await rows.first().focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Control+V');
    await expect(page.getByTestId('register-range-note')).toBeVisible();

    // fill down (Ctrl+D) copies the top cell of the range to the rows below
    await page.keyboard.press('Control+D');
    await expect(page.getByTestId('register-range-note')).toBeVisible();

    // the one-step undo is offered after a bulk write
    if (await page.getByTestId('register-range-undo').count()) {
      await page.getByTestId('register-range-undo').click();
    }
    await page.screenshot({ path: `test-results/range-edit-${c.locale}-${c.w}.png` });
  });
}
