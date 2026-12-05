import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MatReconSettings } from '@/api/matRecon';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MatReconSettingsCard } from './MatReconSettings';

/** B2: computed is ON and the per-site breakdown OFF by default; a save needs a reason. */
const cfg = (over: Partial<MatReconSettings> = {}): MatReconSettings => ({ computed: true, per_site_boq: false, updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings material reconciliation', () => {
  it('has the defaults and saves the per-site switch with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/warehouse/reconciliation/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/warehouse/reconciliation/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ per_site_boq: true, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<MatReconSettingsCard />);
    expect(await screen.findByTestId('matrecon-computed')).toBeChecked();
    expect(screen.getByTestId('matrecon-per-site')).not.toBeChecked();
    await u.click(screen.getByTestId('matrecon-per-site'));
    await u.click(screen.getByTestId('matrecon-save'));
    await u.type(await screen.findByTestId('matrecon-dialog-reason'), 'per site lines');
    await u.click(screen.getByTestId('matrecon-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { computed: true, per_site_boq: true, reason: 'per site lines' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<MatReconSettingsCard />);
    expect(await screen.findByTestId('matrecon-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('matrecon-computed')).toBeDisabled();
  });
});
