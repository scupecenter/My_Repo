import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SC-2 (0.15.1503): the tasks of a cancelled site drop out of My Work (derived live by the API). EN, AR, and a 390px phone.
const CANCELLED = '10000000-0000-4000-8000-000000000003'; // mock task MI129 / A3: its site is cancelled
const VISIBLE = '10000000-0000-4000-8000-000000000001';

for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`My Work drops the tasks of a cancelled site (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/my-work?layout=board');
    await page.getByTestId(`board-task-${VISIBLE}`).waitFor();
    await expect(page.getByTestId(`board-task-${CANCELLED}`)).toHaveCount(0);
  });
}
