import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** ENG-19 (contract 0.15.4918): Settings > RAG thresholds — the one home of every red/amber/green threshold. Nothing is on until saved. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/rag' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('RAG thresholds', () => {
  it('starts with every context off and the suggested numbers, then saves a row with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('rag-thresholds-green-risk_matrix')).toHaveValue('4');
    expect(screen.getByTestId('rag-thresholds-amber-risk_matrix')).toHaveValue('9');
    expect(screen.getByTestId('rag-thresholds-green-progress_spi')).toHaveValue('0.95');
    // the contractor contexts render under their catalogue group
    expect(screen.getByTestId('rag-thresholds-group-contractors')).toBeInTheDocument();
    expect(screen.getByTestId('rag-thresholds-green-contractor_ranking')).toHaveValue('80');
    for (const c of ['risk_matrix', 'progress_spi', 'site_open_snags', 'delay_risk']) {
      expect(screen.getByTestId(`rag-thresholds-on-${c}`)).not.toBeChecked();
    }
    expect(screen.getByTestId('rag-thresholds-save')).toBeDisabled();
    await u.click(screen.getByTestId('rag-thresholds-on-risk_matrix'));
    await u.click(screen.getByTestId('rag-thresholds-save'));
    await u.type(await screen.findByTestId('rag-thresholds-dialog-reason'), 'Colour the risk matrix bands');
    await u.click(screen.getByTestId('rag-thresholds-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('rag-thresholds-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('rag-thresholds-on-risk_matrix')).toBeChecked();
    expect(screen.getByTestId('rag-thresholds-on-progress_spi')).not.toBeChecked();
  }, 30_000);

  it('refuses a wrong order for the direction and numbers outside the range in the form, with no save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    // risk_matrix is lower-is-better: green above amber is invalid
    const g = await screen.findByTestId('rag-thresholds-green-risk_matrix');
    await u.clear(g);
    await u.type(g, '12');
    expect(await screen.findByTestId('rag-thresholds-error-risk_matrix')).toBeInTheDocument();
    expect(screen.getByTestId('rag-thresholds-save')).toBeDisabled();
    await u.clear(g);
    await u.type(g, '500');
    expect(screen.getByTestId('rag-thresholds-error-risk_matrix')).toBeInTheDocument();
    await u.click(screen.getByTestId('rag-thresholds-suggest-risk_matrix'));
    expect(screen.queryByTestId('rag-thresholds-error-risk_matrix')).toBeNull();
    // warehouse_receive_rate is higher-is-better: green below amber is invalid
    const w = screen.getByTestId('rag-thresholds-green-warehouse_receive_rate');
    await u.clear(w);
    await u.type(w, '50');
    expect(await screen.findByTestId('rag-thresholds-error-warehouse_receive_rate')).toBeInTheDocument();
  }, 30_000);

  it('the server refuses an unknown context, a wrong order and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/rag-thresholds');
    const put = (items: object, version = cur.version) =>
      api.put('/settings/rag-thresholds', { version, body: { items, reason: 'Server rules test' } });
    expect(await errCode(put({ not_a_context: { enabled: true, green: 1, amber: 2 } }))).toBe('422:validation_failed');
    expect(await errCode(put({ risk_matrix: { enabled: true, green: 12, amber: 9 } }))).toBe('422:validation_failed');
    expect(await errCode(put({ site_open_snags: { enabled: true, green: 1, amber: 4 } }, cur.version + 5))).toBe('412:precondition_failed');
  });
});
