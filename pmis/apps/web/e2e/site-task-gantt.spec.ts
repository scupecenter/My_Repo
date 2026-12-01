import { expect, test } from '@playwright/test';
import { login } from './helpers';

// ENG-11 (0.15.1450; spec docs/plans/specs/eng-11-task-gantt-critical-path.md): the Tasks layout of the site timeline card and its Critical path switch.
// Off by default (Settings > Screens > Tables); once on, the card offers a third layout with a bar per task, dependency lines and the today line. EN/light and AR/dark.
const CASES = [
  { locale: 'en', theme: 'light' },
  { locale: 'ar', theme: 'dark' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
      }, [c.locale, c.theme]);
      await login(page, 'pm');
    });

    test('off by default, switched on in Settings, draws the task bars and marks the critical path', async ({ page }) => {
      await page.goto('/sites?layout=timeline');
      const href = await page.locator('[data-testid^="timeline-row-"] a').first().getAttribute('href');
      expect(href).toMatch(/\/sites\//);
      await page.goto(href!);
      await page.getByTestId('site-gantt').locator('summary').click();
      await expect(page.getByTestId('gantt-view-timeline')).toBeVisible();
      await expect(page.getByTestId('gantt-view-tasks')).toHaveCount(0);

      await page.goto('/admin/settings/screens/tables');
      await page.getByTestId('sg-tasks').check();
      await page.getByTestId('sg-critical').check();
      await page.getByTestId('sg-save').click();
      await page.getByTestId('sg-dialog-reason').fill('pilot task gantt');
      await page.getByTestId('sg-dialog-submit').click();
      await expect(page.getByTestId('sg-save')).toBeDisabled();

      await page.goto(href!);
      await page.getByTestId('site-gantt').locator('summary').click();
      await page.getByTestId('gantt-view-tasks').click();
      await expect(page.getByTestId('site-task-gantt')).toBeVisible();
      await expect(page.locator('[data-testid^="tgantt-bar-"]').first()).toBeVisible();
      await expect(page.getByTestId('tgantt-today')).toBeAttached();
      await page.getByTestId('tgantt-critical').click();
      await expect(page.getByTestId('tgantt-critical-note')).toBeVisible();
      await expect(page.locator('[data-critical="true"]').first()).toBeVisible();
      await page.getByTestId('site-task-gantt').screenshot({ path: `test-results/site-task-gantt-${c.locale}.png` });
    });
  });
}
