import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { IntegrationRoutes } from './IntegrationLayout';

/** Integration ops screens (spec erp-linkage, PR-B): the mock holds one test-mode ERP link with two runs, a failed journal
 *  row, one parked item, one open conflict and one mismatching reconciliation. */
const page = (path: string) => renderApp(<Routes><Route path="/integration/*" element={<IntegrationRoutes />} /></Routes>, { route: path });

describe('Integration ops screens', () => {
  it('links: the catalogue lists the ERP link with its mode and state', async () => {
    await signIn('pm');
    page('/integration/links');
    const table = await screen.findByTestId('integration-links-table');
    expect(table.textContent).toContain('erp-finance');
    expect(table.textContent).toContain('Finance ERP');
  });

  it('runs: the run list filters by status and rolls a run back with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/integration/runs');
    await screen.findByTestId('integration-runs-table');
    await screen.findByTestId('integration-run-run-2');
    await u.selectOptions(screen.getByTestId('integration-filter-status'), 'failed');
    await waitFor(() => expect(screen.queryByTestId('integration-run-run-1')).toBeNull());
    await u.click(screen.getByTestId('rollback-run-2'));
    await u.type(await screen.findByTestId('reason-input'), 'Bad payload week');
    await u.click(screen.getByTestId('reason-confirm'));
    await screen.findByTestId('toast');
    await u.selectOptions(screen.getByTestId('integration-filter-status'), '');
    await waitFor(() => expect(screen.getByTestId('integration-run-run-2').textContent).toContain('Rolled back'));
  });

  it('journal: the failed row shows its error', async () => {
    await signIn('pm');
    page('/integration/journal');
    const table = await screen.findByTestId('integration-journal-table');
    expect(table.textContent).toContain('PO-118');
    expect(table.textContent).toContain('HTTP 503');
  });

  it('dead letter: re-queue with a reason parks the item back and the row leaves the list', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/integration/dead-letter');
    await screen.findByTestId('dead-delivery-d-1');
    await u.click(screen.getByTestId('requeue-delivery-d-1'));
    await u.type(await screen.findByTestId('reason-input'), 'ERP is back up');
    await u.click(screen.getByTestId('reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('dead-delivery-d-1')).toBeNull());
  });

  it('conflicts: picking the incoming value resolves the conflict with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/integration/conflicts');
    await screen.findByTestId('conflict-c-1');
    expect(screen.queryByTestId('pick-manual-c-1')).toBeNull();
    expect(screen.queryByTestId('pick-newest_wins-c-1')).toBeNull();
    await u.click(screen.getByTestId('pick-erp_wins-c-1'));
    await u.type(await screen.findByTestId('reason-input'), 'ERP leads on totals');
    await u.click(screen.getByTestId('reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('pick-erp_wins-c-1')).toBeNull());
    expect(await screen.findByTestId('toast')).toHaveTextContent('the ERP value was not applied');
  });

  it('reconciliation: run now queues a reconciliation run', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/integration/reconciliation');
    await screen.findByTestId('integration-recon-table');
    await screen.findByTestId('recon-rc-1');
    await u.selectOptions(screen.getByTestId('integration-filter-link'), 'lnk-1');
    await u.click(screen.getByTestId('recon-run-now'));
    await u.type(await screen.findByTestId('reason-input'), 'After the PO-118 fix');
    await u.click(screen.getByTestId('reason-confirm'));
    await screen.findByTestId('toast');
    page('/integration/runs');
    expect(await screen.findByText('Reconciliation', { selector: 'td' })).toBeInTheDocument();
  });

  it('reconciliation: replays the opaque next cursor unchanged and sends no limit', async () => {
    await signIn('pm');
    const cursor = 'opaque+cursor/=with:punctuation';
    const row = { link_id: 'lnk-1', register_key: 'procurement', record_id: 'r-118', field_code: 'total', created_at: '2026-12-08T21:00:00Z', current: 130, incoming: 131, state: 'open', resolution: null };
    const requests: { cursor: string | null; limit: string | null }[] = [];
    server.use(http.get(`${API_BASE}/integration/reconciliation`, ({ request }) => {
      const q = new URL(request.url).searchParams;
      const received = q.get('cursor');
      requests.push({ cursor: received, limit: q.get('limit') });
      if (received === null) return HttpResponse.json({ items: [{ ...row, id: 'first' }], next_cursor: cursor });
      if (received === cursor) return HttpResponse.json({ items: [{ ...row, id: 'second', record_id: null }], next_cursor: null });
      return HttpResponse.json({}, { status: 422 });
    }));
    page('/integration/reconciliation');
    await screen.findByTestId('recon-first');
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect((await screen.findByTestId('recon-second')).querySelectorAll('td')[3]).toHaveTextContent(/^[-]$/);
    expect(requests).toEqual([{ cursor: null, limit: null }, { cursor, limit: null }]);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    await screen.findByTestId('recon-first');
  });

  it('health: the grid shows the link state and the graph renders the flow', async () => {
    await signIn('pm');
    page('/integration/health');
    const grid = await screen.findByTestId('integration-health-grid');
    expect(grid.textContent).toContain('Finance ERP');
    await screen.findByTestId('health-status-erp-finance');
    expect(screen.getByTestId('health-erp-finance')).toHaveTextContent('20%');
    expect(screen.queryByTestId('silence-erp-finance')).toBeNull();
    page('/integration/graph');
    const graph = await screen.findByTestId('integration-graph-table');
    expect(graph.textContent).toContain('procurement');
  });
});
