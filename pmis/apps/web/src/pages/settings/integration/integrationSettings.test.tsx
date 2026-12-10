import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API_BASE, api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from '../Settings';

/** Integration Settings sections (spec erp-linkage, PR-B): global defaults, link policies, templates, identities, ownership.
 *  Every save carries a reason; the versioned doors answer 412 on a stale If-Match. */
const page = (path: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: path });

describe('Integration settings', () => {
  it('global: the grid loads the stored defaults and a change saves with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/global');
    await screen.findByTestId('integration-global-settings');
    const field = await screen.findByTestId('integration-global-skew_seconds');
    const input = field.querySelector('input')!;
    await u.clear(input);
    await u.type(input, '420');
    await u.type(screen.getByTestId('integration-global-reason'), 'Wider replay window for the ERP');
    expect(screen.getByTestId('integration-global-save')).toBeEnabled();
    await u.click(screen.getByTestId('integration-global-save'));
    await screen.findByTestId('toast');
    await waitFor(async () => expect((await api.get<{ skew_seconds: number; version: number }>('/settings/integration/global')).skew_seconds).toBe(420));
  });

  it('policies: create a link in test mode, then edit its dead-letter policy with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/links');
    await screen.findByTestId('integration-link-policies');
    await u.click(screen.getByTestId('policies-new'));
    await u.type(await screen.findByTestId('create-code'), 'erp-hr');
    await u.type(screen.getByTestId('create-label'), 'HR ERP');
    await u.type(screen.getByTestId('create-reason'), 'Second ERP comes in January');
    await u.click(screen.getByTestId('create-save'));
    await screen.findAllByTestId('toast');
    await screen.findByTestId('policies-editor');
    const attempts = await screen.findByTestId('p-dlq-cap');
    const input = attempts.querySelector('input')!;
    await u.clear(input);
    await u.type(input, '5');
    await u.type(screen.getByTestId('policies-reason'), 'The HR ERP is slow');
    await u.click(screen.getByTestId('policies-save'));
    await waitFor(async () => expect((await api.get<{ dlq: {cap: number} }>('/integration/links/lnk-2/policies')).dlq.cap).toBe(5));
  });

  it('link policies: an absent read version does not expose a writable editor', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/integration/links/lnk-1/policies`, () => HttpResponse.json({ id: 'lnk-1', schedule: null, mask_list: [] })));
    page('/admin/settings/integration/links?link=lnk-1');
    await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByTestId('policies-save')).toBeNull();
  });

  it('templates: the shipped template lists; a new local template saves with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/templates');
    const table = await screen.findByTestId('integration-templates-table');
    expect(table.textContent).toContain('Generic REST/JSON');
    await u.click(screen.getByTestId('templates-new'));
    await u.type(await screen.findByTestId('template-code'), 'sap-idoc');
    await u.type(screen.getByTestId('template-label'), 'SAP IDoc');
    await u.selectOptions(screen.getByTestId('template-format'), 'xml');
    fireEvent.change(screen.getByTestId('template-body'), { target: { value: '{"segments": true}' } });
    await u.type(screen.getByTestId('template-reason'), 'SAP pilot');
    await u.click(screen.getByTestId('template-save'));
    await screen.findAllByTestId('toast');
    await waitFor(() => expect(screen.getByTestId('integration-templates-table').textContent).toContain('SAP IDoc'));
  });

  it('identities: a new identity shows its secret once', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/identities');
    await screen.findByTestId('integration-identities-table');
    await u.selectOptions(await screen.findByTestId('identities-link'), 'lnk-1');
    await u.type(screen.getByTestId('identity-label'), 'middleware-staging');
    await u.type(screen.getByTestId('identity-prefixes'), 'po/, grn/');
    await u.type(screen.getByTestId('identity-expiry'), '2027-06-01');
    await u.type(screen.getByTestId('identity-reason'), 'Staging middleware');
    await u.click(screen.getByTestId('identity-save'));
    const secret = await screen.findByTestId('identity-secret-value');
    expect(secret.textContent).toContain('sham_int_secret_');
    await u.click(screen.getByTestId('identity-secret-done'));
    await waitFor(() => expect(screen.getByTestId('integration-identities-table').textContent).toContain('middleware-staging'));
  });

  it('ownership: a field owner changes with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/ownership');
    const table = await screen.findByTestId('integration-ownership-table');
    expect(table.textContent).toContain('total');
    const row = (await screen.findByTestId('integration-ownership-table')).querySelector('tbody tr')!;
    await u.selectOptions(row.querySelector('select')!, 'shared');
    await u.type(screen.getByTestId('ownership-reason'), 'Both sides write totals now');
    await u.click(screen.getByTestId('ownership-save'));
    await screen.findByTestId('toast');
    await waitFor(async () => expect((await api.get<{ items: { owner: string }[] }>('/integration/ownership')).items[0]?.owner).toBe('shared'));
  });

  it('mapping: reads existing rows and version before replacement, and leaves destination masks read-only without delivery enforcement', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/integration/mapping');
    const picker = await screen.findByTestId('mapping-link');
    await screen.findByRole('option', { name: 'Finance ERP' });
    await u.selectOptions(picker, 'lnk-1');
    expect(await screen.findByTestId('vm-from-0')).toHaveValue('USD');
    expect(await screen.findByTestId('refs-table')).toHaveTextContent('PO-102');
    await u.click(screen.getByRole('button', { name: 'rec-102' }));
    await waitFor(() => expect(screen.getByTestId('mapping-record-provenance')).toHaveTextContent('inbound:finance'));
    expect(screen.getByTestId('mapping-record-provenance')).toHaveTextContent('req-102');
    await u.clear(screen.getByTestId('vm-to-0'));
    await u.type(screen.getByTestId('vm-to-0'), 'US dollars');
    await u.type(screen.getByTestId('vm-reason'), 'Use the approved currency label');
    await u.click(screen.getByTestId('vm-save'));
    await waitFor(async () => expect((await api.get<{ rows: { to_value: string }[]; version: number }>('/settings/integration/links/lnk-1/value-maps')).rows[0]?.to_value).toBe('US dollars'));
    const mask = await screen.findByTestId('mask-fields-sub-1');
    expect(mask).toHaveValue('record.cost');
    expect(mask).toBeDisabled();
    expect(screen.getByTestId('mask-save-sub-1')).toBeDisabled();
    expect(screen.getByText('Destination masks are read-only. Delivery does not apply them yet.')).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Incoming invoices' });
    await u.selectOptions(screen.getByTestId('inbound-source'), 'src-1');
    expect(await screen.findByText('Current matching settings are not available. No changes can be saved.')).toBeInTheDocument();
    expect(screen.queryByTestId('inbound-save')).not.toBeInTheDocument();
  });
});
