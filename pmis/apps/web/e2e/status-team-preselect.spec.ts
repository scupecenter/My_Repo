import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Items 30.2/30.3: a team status update reads the teams from the StatusUpdateTeam catalogue, and the "preselect my team" option lives in Settings > Interface, OFF by default (the dialog then starts on the first team). English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: team status update catalogue teams and off-by-default preselect`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/status-updates');
    await page.getByTestId('status-new').click();
    await page.getByTestId('status-scope-team').click();
    const sel = page.getByTestId('status-team');
    await expect(sel).toBeVisible();
    await expect(sel).toHaveValue('cw');
    await expect(sel.getByRole('option')).toHaveCount(2);
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-extra-team_preselect')).not.toBeChecked();
  });
}
