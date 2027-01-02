import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { ImportBatch } from '@/api/types';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterBatch } from './RegisterBatch';

/** DI-14 step 2: the Undo action on the batch screen - the plan, the reason, then the result and the rows that were left. */
const ID = '0b3c9f3e-0000-4000-8000-0000000000bb';
const batch = (over: Partial<ImportBatch> = {}): ImportBatch => ({
  id: ID, template_id: 'TPL-WAREHOUSE', template_version: 1, source: 'template', file_name: 'items.xlsx', status: 'approved', current_level: 2, levels_required: 2, register_key: 'warehouse_items', entity: 'register',
  note: null, counts: { create: 2, update: 1, unchanged: 0, error: 0, pending: 0, approved: 3, rejected: 0, held: 0 }, job_id: null, task_id: null, site_id: null,
  uploaded_by: { id: '1', display_name: 'Entry User', employee_id: '4001' }, uploaded_at: '2026-11-02T08:00:00.000Z', version: 1, ...over,
} as ImportBatch);

const Routed = () => (
  <Routes>
    <Route path="/registers/:key/batches/:batchId" element={<RegisterBatch />} />
  </Routes>
);

const serve = () => server.use(
  http.get(`${API_BASE}/import-batches/:id`, () => HttpResponse.json(batch())),
  http.get(`${API_BASE}/import-batches/:id/rows`, () => HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null, total: 0 } })),
  http.get(`${API_BASE}/import-batches/:id/undo-plan`, () => HttpResponse.json({
    batch_id: ID, status: 'approved', can_undo: true, truncated: false,
    counts: { none: 0, discard_staged: 0, withdraw: 1, restore: 1, retire: 2, skip_changed: 1 },
    items: [
      { row_no: 3, sheet: 'Sheet1', row_key: 'ITM-003', action: 'create', plan: 'retire', reason: '' },
      { row_no: 7, sheet: 'Sheet1', row_key: 'ITM-007', action: 'update', plan: 'skip_changed', reason: 'Changed after the import.' },
    ],
  })),
  http.post(`${API_BASE}/import-batches/:id/undo`, () =>
    HttpResponse.json({ batch_id: ID, discarded: false, voided: 2, restore_submitted: 1, left: [{ row_no: 7, sheet: 'Sheet1', reason: 'Changed after the import.' }] })),
);

describe('RegisterBatch undo panel (DI-14 step 2)', () => {
  it('shows the plan, asks the reason, runs the undo and lists the rows that were left', async () => {
    await signIn('pm');
    serve();
    renderApp(<Routed />, { route: `/registers/warehouse_items/batches/${ID}` });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('batch-undo'));
    // the plan, row by row
    expect(await screen.findByTestId('batch-undo-count-retire')).toHaveTextContent('2');
    expect(screen.getByTestId('batch-undo-count-withdraw')).toHaveTextContent('1');
    expect(screen.getByTestId('batch-undo-item-Sheet1-3')).toHaveTextContent('ITM-003');
    expect(screen.getByTestId('batch-undo-item-Sheet1-7')).toHaveTextContent('Changed after the import.');
    // the reason gate
    expect(screen.getByTestId('batch-undo-run')).toBeDisabled();
    await u.type(screen.getByTestId('batch-undo-reason'), 'Wrong file, sent back');
    await u.click(screen.getByTestId('batch-undo-run'));
    // the result and the left list
    expect(await screen.findByTestId('batch-undo-result')).toHaveTextContent('2');
    expect(screen.getByTestId('batch-undo-left-title')).toBeInTheDocument();
    expect(screen.getByTestId('batch-undo-left-Sheet1-7')).toHaveTextContent('Changed after the import.');
  });

  it('hides the Undo action when the Settings switch is off', async () => {
    await signIn('pm');
    serve();
    server.use(http.get(`${API_BASE}/settings/ui-features`, () =>
      HttpResponse.json({ version: 3, sections: { import_undo: { enabled: false } } })));
    renderApp(<Routed />, { route: `/registers/warehouse_items/batches/${ID}` });
    await screen.findByTestId('page-register-batch');
    await waitFor(() => expect(screen.queryByTestId('batch-undo-bar')).not.toBeInTheDocument());
  });
});
