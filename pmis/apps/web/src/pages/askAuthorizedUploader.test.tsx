import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ReconciliationPage } from './Reconciliation';

/** Upload policy ask_authorized_uploader (migration 6050): the first apply answers 409 with the locked sites; the confirm panel is ticked and the apply is re-sent with accept_locked_sites. */
type Run = Record<string, unknown> & { id: string; version: number };
describe('Master import apply under the policy Ask an authorized uploader', () => {
  it('shows the locked sites, then re-sends the apply with accept_locked_sites', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const bodies: Record<string, unknown>[] = [];
    const run = await api.get<Run>('/master-import/runs/run-0001');
    server.use(http.post(`${API_BASE}/master-import/runs/:id/apply`, async ({ request }) => {
      const b = await request.json() as Record<string, unknown>;
      bodies.push(b);
      if (!b.accept_locked_sites) {
        return HttpResponse.json({ type: 'about:blank', title: 'Not possible now', status: 409, code: 'invalid_transition', detail: 'Two sites are locked.', needs: 'accept_locked_sites', locked_sites: ['S-01', 'S-02'], count: 2, run_id: 'run-0001' }, { status: 409, headers: { 'Content-Type': 'application/problem+json' } });
      }
      return HttpResponse.json({ ...run, status: 'applied', outcome: { batches: [] }, version: 2 });
    }));
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/templates/master-import" element={<ReconciliationPage />} /></Routes>, { route: '/templates/master-import' });
    await u.click(await screen.findByTestId('mi-run-run-0001'));
    await u.click(await screen.findByTestId('mi-apply'));
    await u.type(await screen.findByTestId('mi-apply-reason'), 'Weekly Master file');
    await u.click(screen.getByTestId('mi-apply-confirm'));
    expect(await screen.findByTestId('mi-locked-ask')).toHaveTextContent('S-01');
    await u.click(screen.getByTestId('mi-locked-ok'));
    await u.click(screen.getByTestId('mi-apply-confirm'));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toEqual({ mode: 'submit', reason: 'Weekly Master file' });
    expect(bodies[1]).toEqual({ mode: 'submit', reason: 'Weekly Master file', accept_locked_sites: true });
  }, 30_000);
});
