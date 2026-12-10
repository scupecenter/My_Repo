import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { IdentityCensusSettings, ViewLogSettings } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > access transparency (N-092, read-only part, 0899 / 0.15.899): explanation, review and the who-viewed log. */
const page = (path: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: path });

describe('Access transparency', () => {
  it('a System Admin asks why a user can view sites and sees the granting assignment', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/security/explain');
    await screen.findByTestId('page-access-explanation');
    await u.selectOptions(await screen.findByTestId('accex-user'), (await screen.findByTestId('accex-user')).querySelector('option:not([value=""])')!.getAttribute('value')!);
    await u.selectOptions(screen.getByTestId('accex-module'), 'sites');
    await u.selectOptions(screen.getByTestId('accex-action'), 'view');
    await u.click(screen.getByTestId('accex-run'));
    const allowed = await screen.findByTestId('accex-allowed');
    expect(allowed.textContent).toContain('can');
    expect((await screen.findByTestId('accex-source-0')).textContent).toContain('Assignment as Project Manager');
  });

  it('the access review lists who can use a module, with their actions', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/security/review');
    await screen.findByTestId('page-access-review');
    await u.selectOptions(await screen.findByTestId('accrev-module'), 'sites');
    const table = await screen.findByTestId('accrev-table');
    expect(table.textContent).toContain('Mona Fathi');
    expect(table.textContent).toContain('Samir Ali');
  });

  it('a System Admin turns on staff-card recording with a reason and a step-up, and the setting answers it', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page('/admin/settings/security/viewlog');
    await screen.findByTestId('page-view-log');
    expect(screen.getByTestId('viewlog-save')).toBeDisabled();
    await u.click(screen.getByTestId('viewlog-type-staff'));
    expect(screen.getByTestId('viewlog-save')).toBeEnabled();
    await u.click(screen.getByTestId('viewlog-save'));
    const dialog = await screen.findByTestId('viewlog-dialog');
    expect(dialog.textContent).toContain('Staff cards');
    await u.type(screen.getByTestId('viewlog-dialog-reason'), 'Quarterly access review');
    await u.click(screen.getByTestId('viewlog-dialog-submit'));
    await screen.findByTestId('toast');
    await waitFor(async () => expect((await api.get<ViewLogSettings>('/settings/view-log-settings')).entity_types).toEqual(['staff']));
    expect(screen.getByTestId('viewlog-empty').textContent).toContain('Nothing recorded yet');
  });
  it('a System Admin enables the identity census and sees people and dormant service tokens', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page('/admin/settings/security/census');
    await screen.findByTestId('page-identity-census');
    await u.click(screen.getByTestId('idcensus-enabled'));
    await u.click(screen.getByTestId('idcensus-export_enabled'));
    await u.click(screen.getByTestId('idcensus-save'));
    await screen.findByTestId('idcensus-dialog');
    await u.type(screen.getByTestId('idcensus-dialog-reason'), 'Quarterly identity census');
    await u.click(screen.getByTestId('idcensus-dialog-submit'));
    const table = await screen.findByTestId('idcensus-table');
    expect(table.textContent).toContain('Mona Fathi');
    expect(table.textContent).toContain('Reporting token');
    expect(table.textContent).toContain('Dormant');
    await waitFor(async () => expect((await api.get<IdentityCensusSettings>('/settings/identity-census-settings')).enabled).toBe(true));
  });

});
