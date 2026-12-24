import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Gap 12 (contract 0.15.4084): inbound integrations, Settings > Alerts > Inbound. New sources are off and in dry run; a key secret is shown once. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/inbound' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('inbound integrations', () => {
  it('adds a source that is off and in dry run, then shows a new key secret once', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('inbound-add'));
    await u.type(await screen.findByTestId('inbound-code'), 'erp-po');
    await u.type(screen.getByTestId('inbound-label'), 'ERP purchase orders');
    await pickSelect(u, screen.getByTestId('inbound-register'), 'issues');
    await u.type(screen.getByTestId('inbound-map'), 'po.number=reference');
    await u.type(await screen.findByTestId('inbound-source-dialog-reason'), 'Connect the ERP');
    await u.click(screen.getByTestId('inbound-source-dialog-submit'));
    const on = await screen.findByTestId('inbound-on-erp-po');
    expect(on).not.toBeChecked();
    expect(screen.getByTestId('inbound-dry-erp-po')).toBeChecked();
    await u.click(screen.getByTestId('inbound-newkey-erp-po'));
    await u.type(await screen.findByTestId('inbound-key-dialog-reason'), 'First key');
    await u.click(screen.getByTestId('inbound-key-dialog-submit'));
    expect(await screen.findByTestId('inbound-secret-value')).toHaveTextContent('demo-secret-shown-once');
    await u.click(screen.getByTestId('inbound-secret-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('inbound-secret-value')).toBeNull());
  }, 30_000);

  it('switches a source to stage changes to existing records, with a match field from its map', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('inbound-add'));
    await u.type(await screen.findByTestId('inbound-code'), 'erp-upd');
    await u.type(screen.getByTestId('inbound-label'), 'ERP updates');
    await pickSelect(u, screen.getByTestId('inbound-register'), 'issues');
    await u.type(screen.getByTestId('inbound-map'), 'po.number=reference');
    await u.type(await screen.findByTestId('inbound-source-dialog-reason'), 'Connect the ERP');
    await u.click(screen.getByTestId('inbound-source-dialog-submit'));
    await u.click(await screen.findByTestId('inbound-mode-erp-upd'));
    await pickSelect(u, await screen.findByTestId('inbound-mode-select'), 'propose_change');
    await pickSelect(u, screen.getByTestId('inbound-match-field'), 'reference');
    await u.type(await screen.findByTestId('inbound-mode-dialog-reason'), 'Update by reference');
    await u.click(screen.getByTestId('inbound-mode-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('inbound-mode-dialog')).toBeNull());
    await u.click(screen.getByTestId('inbound-mode-erp-upd'));
    expect(await screen.findByTestId('inbound-mode-select')).toHaveValue('propose_change');
  }, 30_000);

  it('opens the held files and the staged changes of a source', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('inbound-add'));
    await u.type(await screen.findByTestId('inbound-code'), 'erp-fil');
    await u.type(screen.getByTestId('inbound-label'), 'ERP files');
    await pickSelect(u, screen.getByTestId('inbound-register'), 'issues');
    await u.type(await screen.findByTestId('inbound-source-dialog-reason'), 'Connect the ERP');
    await u.click(screen.getByTestId('inbound-source-dialog-submit'));
    await u.click(await screen.findByTestId('inbound-files-erp-fil'));
    expect(await screen.findByTestId('inbound-files')).toBeInTheDocument();
    await u.click(screen.getByTestId('inbound-props-erp-fil'));
    expect(await screen.findByTestId('inbound-proposals')).toBeInTheDocument();
  }, 30_000);

  it('activates the retry policy of a source with the chosen numbers (9901)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('inbound-add'));
    await u.type(await screen.findByTestId('inbound-code'), 'erp-retry');
    await u.type(screen.getByTestId('inbound-label'), 'ERP retry');
    await u.selectOptions(screen.getByTestId('inbound-register'), 'issues');
    await u.type(screen.getByTestId('inbound-map'), 'po.number=reference');
    await u.type(await screen.findByTestId('inbound-source-dialog-reason'), 'Connect the ERP');
    await u.click(screen.getByTestId('inbound-source-dialog-submit'));
    await u.click(await screen.findByTestId('inbound-retry-policy-erp-retry'));
    expect(await screen.findByTestId('inbound-retry-policy-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('inbound-retry-policy-enabled'));
    await u.clear(screen.getByTestId('inbound-retry-max'));
    await u.type(screen.getByTestId('inbound-retry-max'), '3');
    await u.click(screen.getByTestId('inbound-retry-alert'));
    await u.type(await screen.findByTestId('inbound-retry-policy-dialog-reason'), 'Retry three times and alert');
    await u.click(screen.getByTestId('inbound-retry-policy-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('inbound-retry-policy-dialog')).toBeNull());
    await u.click(screen.getByTestId('inbound-retry-policy-erp-retry'));
    expect(await screen.findByTestId('inbound-retry-policy-enabled')).toBeChecked();
    expect(screen.getByTestId('inbound-retry-max')).toHaveValue('3');
    expect(screen.getByTestId('inbound-retry-alert')).toBeChecked();
  }, 30_000);

  it('the server refuses a bad code and a missing reason', async () => {
    await signIn('pm');
    const body = { code: 'X', label: 'a', register_key: 'issues', field_map: [], enabled: false, dry_run: true, daily_cap: 10, rate_per_min: 10, ip_allowlist: [], reason: 'Test source' };
    expect(await errCode(api.post('/settings/integrations/inbound/sources', { body }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/inbound/sources', { body: { ...body, code: 'good-code', reason: '' } }))).toBe('422:validation_failed');
  });
});
