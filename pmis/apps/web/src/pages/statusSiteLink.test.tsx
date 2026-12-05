import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { StatusUpdate } from '@/api/types';
import { statusLinkCfg } from '@/mocks/statusSiteLink';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { StatusUpdates } from './StatusUpdates';
import { SettingsRoutes } from './settings/Settings';

const REASON = 'The leads name the site of a region update';

/** Gap 28 (4230): a weekly status update can name one site, behind a Settings switch (off by default). */
describe('A site on a weekly status update', () => {
  beforeEach(() => {
    statusLinkCfg.enabled = false;
    statusLinkCfg.version = 1;
    statusLinkCfg.updated_at = null;
    statusLinkCfg.updated_by = null;
  });

  it('the switch is off by default and the settings screen turns it on with a reason and a step-up', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    expect((await api.get<{ enabled: boolean }>('/settings/status-site-link')).enabled).toBe(false);
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/weekly-status' });
    await screen.findByTestId('page-status-site-link');
    expect(screen.getByTestId('statuslink-save')).toBeDisabled();
    await u.click(screen.getByTestId('statuslink-enabled'));
    await u.click(screen.getByTestId('statuslink-save'));
    await u.type(await screen.findByTestId('statuslink-dialog-reason'), REASON);
    await u.click(screen.getByTestId('statuslink-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/settings/status-site-link')).enabled).toBe(true));
  });

  it('a lead names a site on a new region update; the pick sets the region and the row shows the site chip', async () => {
    await signIn('pm');
    statusLinkCfg.enabled = true;
    const u = userEvent.setup();
    renderApp(<StatusUpdates />);
    await screen.findByTestId('page-status-updates');
    await u.click(await screen.findByTestId('status-new'));
    const dialog = await screen.findByTestId('status-dialog');
    await u.type(within(dialog).getByTestId('reg-site-search'), 'TR10');
    await u.click(await within(dialog).findByTestId('reg-site-opt-TR101'));
    // the site sits in region 1: the region of the update follows the site
    expect(screen.getByTestId('status-region')).toHaveValue('1');
    await u.type(screen.getByTestId('status-summary'), 'CW on plan at TR101');
    await u.click(screen.getByTestId('status-dialog-submit'));
    const chip = (await screen.findAllByText('TR101', { selector: 'b' }))[0].closest('a');
    expect(chip?.getAttribute('href')).toBe(`/sites/${siteIdOf(0)}`);
  });

  it('the toolbar filters the list by the named site while the switch is on', async () => {
    await signIn('pm');
    statusLinkCfg.enabled = true;
    const created = await api.post<StatusUpdate>('/status-updates', { body: { scope: 'region', region_id: 1, health: 'on_track', summary: 'TR101 on plan', site_id: siteIdOf(0) } });
    const u = userEvent.setup();
    renderApp(<StatusUpdates />);
    await screen.findByTestId('page-status-updates');
    await screen.findByTestId(`status-summary-${created.id}`);
    const filter = screen.getByTestId('status-filter-site');
    await u.type(within(filter).getByTestId('reg-site-search'), 'TR10');
    await u.click(await screen.findByTestId('reg-site-opt-TR101'));
    await waitFor(() => expect(screen.queryByText('Civil works on plan in Tripoli. Three sites reach CW PAC this week.')).toBeNull());
    expect(screen.getByTestId(`status-summary-${created.id}`)).toBeInTheDocument();
  });

  it('with the switch off there is no site field and the api refuses one; a region update names only a site of its region', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<StatusUpdates />);
    await screen.findByTestId('page-status-updates');
    expect(screen.queryByTestId('status-filter-site')).toBeNull();
    await u.click(await screen.findByTestId('status-new'));
    await screen.findByTestId('status-dialog');
    expect(screen.queryByTestId('reg-site-search')).toBeNull();
    await u.keyboard('{Escape}');
    await expect(api.post('/status-updates', { body: { scope: 'region', region_id: 1, health: 'on_track', summary: 'no site allowed', site_id: siteIdOf(0) } })).rejects.toMatchObject({ status: 403 });
    statusLinkCfg.enabled = true;
    // siteIdOf(1) sits in region 2, the update is for region 1
    await expect(api.post('/status-updates', { body: { scope: 'region', region_id: 1, health: 'on_track', summary: 'wrong region site', site_id: siteIdOf(1) } })).rejects.toMatchObject({ status: 422 });
  });
});
