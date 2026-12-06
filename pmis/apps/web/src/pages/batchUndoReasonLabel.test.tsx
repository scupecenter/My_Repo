import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { ImportBatch } from '@/api/types';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterBatch } from './RegisterBatch';

const ID = '0b3c9f3e-0000-4000-8000-0000000000bb';
const applied = {
  id: ID, template_id: 'TPL-ISSUES', template_version: 1, source: 'template', file_name: 'issues.xlsx', status: 'applied', current_level: 2, levels_required: 2,
  register_key: 'issues', entity: 'record', note: null, counts: { create: 3, update: 0, unchanged: 0, error: 0, pending: 0, approved: 3, rejected: 0, held: 0 },
  job_id: null, task_id: null, site_id: null, uploaded_by: { id: '1', display_name: 'Entry User', employee_id: '4001' }, uploaded_at: '2026-11-02T08:00:00.000Z', version: 3,
} as unknown as ImportBatch;

describe('Applied register batch: the undo panel', () => {
  it('gives the undo reason input an accessible name, not only a placeholder', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/import-batches/:id`, () => HttpResponse.json(applied)),
      http.get(`${API_BASE}/import-batches/:id/rows`, () => HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null } })),
    );
    renderApp(<Routes><Route path="/registers/:key/batches/:batchId" element={<RegisterBatch />} /></Routes>, { route: `/registers/issues/batches/${ID}` });
    await screen.findByTestId('batch-undo-panel');
    const input = screen.getByTestId('batch-undo-reason');
    expect(input.getAttribute('aria-label')).toBeTruthy();
    expect(input.getAttribute('aria-label')).toBe(input.getAttribute('placeholder'));
  });
});
