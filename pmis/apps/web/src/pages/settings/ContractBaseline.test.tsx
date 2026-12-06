import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { ContractBaselineSettings } from '@/api/contractBaseline';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ContractBaselineSettingsCard } from './ContractBaselineSettings';

/** ENG-22: the contract baseline switch. Off by default; a save needs a reason. */
const cfg = (over: Partial<ContractBaselineSettings> = {}): ContractBaselineSettings => ({ boq_wins: true, updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings > Workflow contract baseline', () => {
  it('is on by default and saves a change with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/warehouse/contract-baseline/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/warehouse/contract-baseline/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ boq_wins: false, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<ContractBaselineSettingsCard />);
    expect(await screen.findByTestId('cb-boq-wins')).toBeChecked();
    await u.click(screen.getByTestId('cb-boq-wins'));
    await u.click(screen.getByTestId('cb-save'));
    await u.type(await screen.findByTestId('cb-dialog-reason'), 'same baseline');
    await u.click(screen.getByTestId('cb-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { boq_wins: false, reason: 'same baseline' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/contract-baseline/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<ContractBaselineSettingsCard />);
    expect(await screen.findByTestId('cb-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('cb-boq-wins')).toBeDisabled();
  });
});
