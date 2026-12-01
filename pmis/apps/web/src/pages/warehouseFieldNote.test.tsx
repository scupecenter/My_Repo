import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { siteIdOf, siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** WH-10 (contract 0.15.1592, migration 1592): the new site document dialog of the Movements tab — the "field note" with its optional order,
 * task and snag links, the document type suggested from the task, and the unit and last quantity of a picked item. */
describe('New site document (field note)', () => {
  it('suggests the type from the task, fills the last quantity of the item and posts the document with its links', async () => {
    const siteId = siteIdOf(0);
    const taskId = '70000000-0000-4000-8000-0000000000b1';
    server.use(
      http.get(`${API_BASE}/sites/:id/tasks`, () => HttpResponse.json({ stages: [{ code: 'MS3', name_en: 'Telecom installation', tasks: [{ id: taskId, task_code: 'CW-42', name_en: 'Dismantle fence', stream_code: 'CW', state: 'in_progress' }] }] })),
      http.get(`${API_BASE}/warehouse/movements/last-line`, () => HttpResponse.json({ qty: 7, record_type: 'cw_rn', doc_no: 'RN-2026-0001', at: '2026-11-20T08:00:00Z', uom: 'pcs' })),
    );
    let posted: Record<string, unknown> | null = null;
    server.use(http.post(`${API_BASE}/warehouse/movements`, async ({ request }) => {
      posted = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ id: 'c0000000-0000-4000-8000-000000000099', doc_no: 'RN-2026-0010', record_type: posted.record_type, kind: 'return', status: 'pending', site_id: posted.site_id, site_code: 'TR101', register_record_id: null, reserved: false, version: 1, doc_no_locked: false, sequence_key: null, doc_date: null, lines: [], created_by: { id: 'u1', display_name: 'Demo' }, created_at: '2026-12-01T08:00:00Z', posted_at: null }, { status: 201 });
    }));
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await screen.findByTestId('wh-mv-status-DN-2026-0101');
    await u.click(screen.getByTestId('wh-mv-new'));
    const dlg = await screen.findByTestId('wh-nd-dialog');
    await u.selectOptions(within(dlg).getByTestId('wh-nd-site'), siteId);
    // the task suggests the document type: CW stream + a dismantle task -> CW return note
    const taskSel = within(dlg).getByTestId('wh-nd-task');
    await waitFor(() => expect(within(taskSel).getByRole('option', { name: /CW-42/ })).toBeInTheDocument());
    await u.selectOptions(taskSel, taskId);
    expect(within(dlg).getByTestId('wh-nd-type')).toHaveValue('cw_rn');
    await u.selectOptions(within(dlg).getByTestId('wh-nd-reason'), 'Dismantle');
    const itemSel = within(dlg).getByTestId('wh-nd-item-0');
    await waitFor(() => expect(within(itemSel).getByRole('option', { name: /ANT-900/ })).toBeInTheDocument());
    await u.selectOptions(itemSel, within(itemSel).getByRole('option', { name: /ANT-900/ }));
    await waitFor(() => expect(within(dlg).getByTestId('wh-nd-qty-0')).toHaveValue(7));
    expect(within(dlg).getByTestId('wh-nd-unit-0')).toHaveTextContent('pcs');
    await u.click(within(dlg).getByTestId('wh-nd-dialog-submit'));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({ record_type: 'cw_rn', site_id: siteId, task_id: taskId, reason: 'Dismantle' });
    expect(posted!.lines).toHaveLength(1);
    expect((posted!.lines as { qty: number }[])[0]!.qty).toBe(7);
    expect(posted!.snag_id).toBeUndefined();
    await waitFor(() => expect(screen.queryByTestId('wh-nd-dialog')).not.toBeInTheDocument());
  });

  it('keeps the chosen document type when a task is linked afterwards', async () => {
    const siteId = siteIdOf(1);
    const taskId = '70000000-0000-4000-8000-0000000000b2';
    server.use(
      http.get(`${API_BASE}/sites/:id/tasks`, () => HttpResponse.json({ stages: [{ code: 'MS2', name_en: 'Civil works', tasks: [{ id: taskId, task_code: 'CW-01', name_en: 'Foundation', stream_code: 'CW', state: 'in_progress' }] }] })),
    );
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await u.click(await screen.findByTestId('wh-mv-new'));
    const dlg = await screen.findByTestId('wh-nd-dialog');
    await u.selectOptions(within(dlg).getByTestId('wh-nd-type'), 'te_rn');
    await u.selectOptions(within(dlg).getByTestId('wh-nd-site'), siteId);
    const taskSel = within(dlg).getByTestId('wh-nd-task');
    await waitFor(() => expect(within(taskSel).getByRole('option', { name: /CW-01/ })).toBeInTheDocument());
    await u.selectOptions(taskSel, taskId);
    // the person already chose the type, so the task no longer changes it
    expect(within(dlg).getByTestId('wh-nd-type')).toHaveValue('te_rn');
    expect(siteMeta(1).code).toBeTruthy();
  });
});
