import { expect, test } from '@playwright/test';
import { login } from './helpers';
import { pickSelect } from './select';

// W2 of plan 2026-11-23-next-ui-cleanup: the view switcher of Site Master on a register (Procurement): list, wide table, board and map, in en
// (light) and ar (dark, RTL: the wide table and its scroller stay LTR). A saved view keeps the layout. Synthetic data of the mocks only.
const CASES = [
  { locale: 'en', theme: 'light', table: 'Table', wide: 'Wide table', board: 'Board', map: 'Map' },
  { locale: 'ar', theme: 'dark', table: 'جدول', wide: 'جدول عريض', board: 'لوحة', map: 'خريطة' },
] as const;

for (const c of CASES) {
  test(`W2 register views: Procurement list, wide, board, map (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');
    await page.getByTestId('nav-procurement').click();
    await expect(page.getByTestId('register-list-card')).toBeVisible();
    // the View menu: one button, a menu of layouts
    const item = (id: string) => page.getByTestId(`register-layout-${id}`);
    // the Layout panel is a toggle popover: a click that lands while it is
    // still open (or closing) shuts it instead of opening it, and the item
    // then never appears. Open it until the item is actually visible.
    const pick = async (id: string) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!(await item(id).isVisible())) await page.getByTestId('register-view').click();
        try { await expect(item(id)).toBeVisible({ timeout: 3_000 }); break; } catch { if (attempt === 2) throw new Error(`layout panel did not open for ${id}`); }
      }
      await item(id).click();
    };
    await page.getByTestId('register-view').click();
    await expect(item('map')).toContainText(c.map);
    await expect(item('board')).toContainText(c.board);
    await expect(item('wide')).toContainText(c.wide);
    await page.keyboard.press('Escape');

    // wide table: LTR, # and Site ID frozen, an editable cell of a record in entry
    await pick('wide');
    await expect(page).toHaveURL(/layout=wide/);
    await expect(page.getByTestId('register-wide-table')).toBeVisible();
    await expect(page.getByTestId('register-wide-table')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByTestId('register-wide-scroll')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByTestId('register-view')).toHaveAttribute('aria-label', new RegExp(c.wide));
    await expect(page.locator('[data-testid^="wide-edit-"]').first()).toBeVisible();

    // board: columns by Order Status, then by approval state
    await pick('board');
    await expect(page).toHaveURL(/layout=board/);
    await expect(page.getByTestId('register-board')).toHaveAttribute('data-by', 'order_status');
    await expect(page.getByTestId('board-col-Open')).toBeVisible();
    await page.getByTestId('register-view').click(); // the board's grouping lives in the Layout panel (V1)
    await pickSelect(page, page.getByTestId('register-board-by'), 'state');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('board-col-approved')).toBeVisible();
    // a card opens the record drawer
    await page.locator('[data-testid^="board-record-"]').first().click();
    await expect(page.getByTestId('register-drawer-body')).toBeVisible();
    await page.getByTestId('reg-close').click();

    // map: the Site Master map, narrowed to the sites of the records
    await pick('map');
    await expect(page).toHaveURL(/layout=map/);
    await expect(page.getByTestId('register-map')).toBeVisible();
    await expect(page.getByTestId('register-map-note')).toBeVisible();

    // a saved view keeps the layout
    await pick('board');
    await expect(page.getByTestId('register-board')).toBeVisible();
    await page.getByTestId('views-save').click();
    await page.getByTestId('views-name').fill(`W2 board ${c.locale}`);
    await page.getByTestId('views-name-ok').click();
    await pick('list'); // back to the list
    await expect(page.getByTestId('register-list-card')).toBeVisible();
    await page.getByRole('tab', { name: `W2 board ${c.locale}` }).click();
    await expect(page.getByTestId('register-board')).toBeVisible();
    await expect(page).toHaveURL(/board_by=state/);
  });
}
