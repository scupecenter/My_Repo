import { expect, test } from '@playwright/test';
import { login, withStepUp } from './helpers';
import { pickSelect } from './select';

// Registers: manual entry create -> submit (L1) -> approve (L2), and a Responsibility Matrix edit. EN/light and AR/dark (RTL, dark tokens).
const CASES = [
  { locale: 'en', theme: 'light', group: 'PMO', proc: 'Procurement', approved: 'Approved', matrix: 'Responsibility Matrix' },
  { locale: 'ar', theme: 'dark', group: 'السجلات التشغيلية (PMO)', proc: 'المشتريات', approved: 'معتمد', matrix: 'مصفوفة المسؤوليات' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [c.locale, c.theme]);
      await login(page, 'pm');
      await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');
      if (c.theme === 'dark') await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });

    test('procurement record: create, submit, approve (L1 then L2)', async ({ page }) => {
      await expect(page.getByTestId('sidebar')).toContainText(c.group);
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(c.locale === 'ar' ? c.proc : 'Procurement');
      await expect(page.getByTestId('register-tools')).toBeVisible();
      await page.getByTestId('register-new').click();
      await page.getByTestId('reg-site-search').fill('TR101');
      await page.getByTestId('reg-site-opt-TR101').click();
      await pickSelect(page, page.getByTestId('reg-field-scope'), 'CW');
      await pickSelect(page, page.getByTestId('reg-field-delivery'), 'Outsourced');
      await page.getByTestId('reg-field-order_status').fill('Open');
      await page.getByTestId('reg-field-pr_no').fill('PR-2026-E2E');
      await page.getByTestId('reg-submit').click();
      // two fixed levels (owner decision 2026-11-01): the submission goes straight to L2, there is no middle review step
      await expect(page.getByTestId('register-drawer-body')).toHaveAttribute('data-state', 'in_approval');
      await expect(page.getByTestId('reg-review')).toHaveCount(0);
      await page.getByTestId('reg-approve').click();
      await expect(page.getByTestId('register-drawer-body')).toHaveAttribute('data-state', 'approved');
      await expect(page.getByTestId('reg-state')).toHaveText(c.approved);
      await page.getByTestId('reg-close').click();
      await page.getByTestId('register-search').fill('PR-2026-E2E');
      await expect(page.locator('[data-testid^="reg-row-"][data-state="approved"]')).toHaveCount(1);
    });

    test('dismantle: a closed part without its RN reference shows the server rule', async ({ page }) => {
      // Dismantle has no independent register entry (it is a Site Hub sub-menu); its creation form is reached as ?record=new, as from the site tab
      await page.goto('/registers/dismantle?record=new');
      await expect(page.getByTestId('page-register-dismantle')).toBeVisible();
      await page.getByTestId('reg-site-search').fill('WM103');
      await page.getByTestId('reg-site-opt-WM103').click();
      await pickSelect(page, page.getByTestId('reg-record-type'), 'te');
      await page.getByTestId('reg-field-rfd_date').fill('2026-09-01');
      await page.getByTestId('reg-field-closed').check();
      await page.getByTestId('reg-save').click();
      await expect(page.getByTestId('reg-error-closing_rn_ref')).toBeVisible();
    });

    test('permits: the expiry switch hides the date and marks the permit permanent', async ({ page }) => {
      await page.getByTestId('nav-permits_hse').click();
      await page.getByTestId('register-new').click();
      await expect(page.getByTestId('reg-field-valid_to')).toBeVisible();
      await page.getByTestId('reg-field-has_expiry').uncheck();
      await expect(page.getByTestId('reg-field-valid_to')).toHaveCount(0);
      await expect(page.getByTestId('reg-permanent')).toBeVisible();
    });

    test('matrix: edit a holder, publish with a reason and re-authentication', async ({ page }) => {
      await page.getByTestId('nav-admin.users').click();
      await page.getByTestId('people-tab-matrix').click();
      await expect(page.getByTestId('page-matrix')).toBeVisible();
      await expect(page.getByTestId('page-matrix')).toContainText(c.matrix);
      await expect(page.getByTestId('matrix-row-procurement')).toBeVisible();
      await expect(page.getByTestId('matrix-rule-pre_cw-1')).toBeVisible();
      const cell = page.getByTestId('matrix-cell-pre_cw-1');
      await cell.getByTestId('matrix-add').click();
      await page.getByTestId('matrix-picker-q').fill('Demo');
      await page.getByTestId('matrix-opt-user-1210').click();
      await expect(cell.getByTestId('person-id-1210')).toBeVisible();
      await expect(page.getByTestId('matrix-dirty')).toContainText('1');
      await page.getByTestId('matrix-publish').click();
      await page.getByTestId('matrix-reason').fill('Cover Middle region');
      await withStepUp(page, () => page.getByTestId('matrix-publish-confirm').click());
      await expect(page.getByTestId('matrix-dirty')).toContainText('0');
      await expect(page.getByTestId('matrix-cell-pre_cw-1').getByTestId('person-id-1210')).toBeVisible();
    });
  });
}
