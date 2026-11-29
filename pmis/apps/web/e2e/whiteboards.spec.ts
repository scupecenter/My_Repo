import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-096 / C-107: Whiteboards. A writer creates a board, adds a note, branches from it, moves it with the keyboard and hides the board (kept). EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`whiteboard: board, note, branch, move, hide (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/library/whiteboards');
    await expect(page.getByTestId('page-whiteboards')).toBeVisible();
    const title = `E2E board ${c.locale} ${Date.now()}`;
    await page.getByTestId('wb-new-title').fill(title);
    await page.getByTestId('wb-new').click();
    await expect(page.getByTestId('wb-board-title')).toHaveText(title);
    await page.getByTestId('wb-note-text').fill('Phase 1');
    await page.getByTestId('wb-add').click();
    const note = page.getByRole('button', { name: /^Phase 1\./ });
    await expect(note).toBeVisible();
    await page.getByTestId('wb-note-text').fill('Survey');
    await page.getByTestId('wb-branch').click();
    await expect(page.getByRole('button', { name: /^Survey\./ })).toBeVisible();
    await expect(page.locator('[data-testid^="wb-link-"]')).toHaveCount(1);
    await page.screenshot({ path: `test-results/whiteboards-${c.locale}.png` });
    const x = Number(await note.getAttribute('data-x'));
    await note.focus();
    await page.keyboard.press('ArrowRight');
    await expect(note).toHaveAttribute('data-x', String(x + 10));
    page.once('dialog', (d) => void d.accept());
    await page.getByTestId('wb-hide-board').click();
    await expect(page.getByTestId('wb-board')).toHaveCount(0);
    await expect(page.getByTestId('wb-list').getByText(title)).toHaveCount(0);
  });
}
