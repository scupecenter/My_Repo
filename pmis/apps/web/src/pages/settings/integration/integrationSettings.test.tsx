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
    expect(secret.textContent).toContain('workspace_int_secret_');
    await u.click(screen.getByTestId('identity-secret-done'));
    await waitFor(() => expect(screen.getByTestId('integration-identities-table').textContent).toContain('middleware-staging'));
  });

  it('identities: shows expiry timing from existing data without treating revoked or invalid identities as active', async () => {
    await signIn('pm');
    const now = Date.now();
    const when = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    const row = (id: string, expires_at: string, revoked_at: string | null = null) => ({ id, expires_at, revoked_at, label: id, link_id: 'lnk-1', prefixes: [], ip_allowlist: [], last_used_at: null });
    server.use(http.get(`${API_BASE}/settings/integration/identities`, () => HttpResponse.json({ identities: [
      row('time-left', when(60)), row('expires-soon', when(4)), row('expired', when(-1)), row('revoked', when(60), when(-1)), row('unknown', ''),
    ] })));
    page('/admin/settings/integration/identities');
    expect(await screen.findByTestId('identity-expiry-time-left')).toHaveTextContent('2 full days left');
    expect(screen.getByTestId('identity-expiry-expires-soon')).toHaveTextContent('Less than 24 hours left');
    expect(screen.getByTestId('identity-expiry-expired')).toHaveTextContent('Expired');
    expect(screen.getByTestId('identity-revoked')).toHaveTextContent('Revoked');
    expect(screen.getByTestId('identity-expiry-revoked')).not.toHaveTextContent('left');
    expect(screen.getByTestId('identity-expiry-unknown')).toHaveTextContent('Expiry unknown');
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

  it('mapping: reads existing rows and version before replacement, saves destination masks, binds the inbound source, and adds a destination', async () => {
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
    expect(mask).not.toBeDisabled();
    await u.clear(mask);
    await u.type(mask, 'record.cost\nrecord.margin');
    await u.type(screen.getByTestId('mask-reason-sub-1'), 'Hide cost and margin from this destination');
    await u.click(screen.getByTestId('mask-save-sub-1'));
    await waitFor(async () => expect((await api.get<{ subscriptions: { masked_fields: string[] }[] }>('/settings/integration/subscriptions', { query: { link: 'lnk-1' } })).subscriptions[0]?.masked_fields).toEqual(['record.cost', 'record.margin']));
    await screen.findByRole('option', { name: 'Incoming invoices' });
    await u.selectOptions(screen.getByTestId('inbound-source'), 'src-1');
    expect(await screen.findByTestId('inbound-save')).toBeInTheDocument();
    const bind = screen.queryByText('Bind this source to the selected link'); if (bind) await u.click(bind);
    await u.selectOptions(screen.getByTestId('inbound-mode'), 'upsert');
    await u.type(screen.getByTestId('inbound-key'), 'external_ref');
    await u.type(screen.getByTestId('inbound-reason'), 'Match incoming invoices by their external reference');
    await u.click(screen.getByTestId('inbound-save'));
    await waitFor(async () => expect((await api.get<{ sources: { match_mode: string; match_key: string }[] }>('/settings/integrations/inbound')).sources[0]).toMatchObject({ match_mode: 'upsert', match_key: 'external_ref' }));
    await u.type(screen.getByTestId('sub-label'), 'ERP events');
    await u.type(screen.getByTestId('sub-target'), 'https://erp.example.test/hook');
    await u.type(screen.getByTestId('sub-secret'), 'sealed-secret-value');
    await u.type(screen.getByTestId('sub-reason'), 'Send record changes to the ERP');
    await u.click(screen.getByTestId('sub-save'));
    await waitFor(async () => expect((await api.get<{ subscriptions: { label: string }[] }>('/settings/integration/subscriptions', { query: { link: 'lnk-1' } })).subscriptions.map((s) => s.label)).toContain('ERP events'));
  });
  it('mapping: a failed authoritative read never shows a replacement editor', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/integration/links/lnk-1/value-maps`, () => HttpResponse.json({}, { status: 404 })));
    page('/admin/settings/integration/mapping');
    await screen.findByRole('option', { name: 'Finance ERP' });
    await userEvent.selectOptions(screen.getByTestId('mapping-link'), 'lnk-1');
    await screen.findByTestId('state-error-retry');
    expect(screen.queryByTestId('vm-save')).toBeNull();
    expect(screen.queryByTestId('vm-add')).toBeNull();
  });

  it('mapping: duplicates cannot be posted and replacement sends only allowed fields at the read version', async () => {
    await signIn('pm');
    const writes: { version: string | null; body: unknown }[] = [];
    const url = `${API_BASE}/settings/integration/links/lnk-1/value-maps`;
    const current = { field_code: 'total', map_kind: 'value', from_value: '100', to_value: 'One hundred', precision: null };
    server.use(http.get(url, () => HttpResponse.json({ rows: [{ ...current, created_at: '2026-12-01' }], version: 13 })),
      http.put(url, async ({ request }) => { writes.push({ version: request.headers.get('If-Match'), body: await request.json() }); return HttpResponse.json({ rev: 14 }); }));
    page('/admin/settings/integration/mapping');
    const u = userEvent.setup();
    await screen.findByRole('option', { name: 'Finance ERP' });
    await u.selectOptions(screen.getByTestId('mapping-link'), 'lnk-1');
    await u.click(await screen.findByTestId('vm-add'));
    fireEvent.change(screen.getByTestId('vm-field-1'), { target: { value: 'total' } });
    fireEvent.change(screen.getByTestId('vm-from-1'), { target: { value: '100' } });
    fireEvent.change(screen.getByTestId('vm-to-1'), { target: { value: 'Different label' } });
    await u.type(screen.getByTestId('vm-reason'), 'Approved label change');
    expect(screen.getByTestId('vm-save')).toBeDisabled();
    expect(writes).toHaveLength(0);
    fireEvent.change(screen.getByTestId('vm-from-1'), { target: { value: '200' } });
    await u.click(screen.getByTestId('vm-save'));
    await waitFor(() => expect(writes).toEqual([{ version: '"13"', body: { reason: 'Approved label change', rows: [{ ...current, sort: 0 }, { ...current, from_value: '200', to_value: 'Different label', sort: 1 }] } }]));
  });

});
