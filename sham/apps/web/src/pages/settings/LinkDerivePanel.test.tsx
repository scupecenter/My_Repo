import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { LinkDerivePanel } from './LinkDerivePanel';

describe('LinkDerivePanel (L1)', () => {
  it('lists the rules and switches one off with a reason, removing nothing', async () => {
    await signIn('pm');
    let saved: { rules?: { enabled?: boolean }[]; reason?: string } = {};
    server.use(
      http.get(`${API_BASE}/settings/register-link-derive`, () => HttpResponse.json({ version: 1, updated_at: null, updated_by: null, rules: [{ register_key: 'warehouse', field: 'procurement_order_id', from_field: 'region', to_field: 'region', enabled: true }] }, { headers: { ETag: '"1"' } })),
      http.put(`${API_BASE}/settings/register-link-derive`, async ({ request }) => { saved = (await request.json()) as typeof saved; return HttpResponse.json({ version: 2, updated_at: null, updated_by: null, rules: saved.rules ?? [] }, { headers: { ETag: '"2"' } }); }),
    );
    renderApp(<LinkDerivePanel />);
    const sw = await screen.findByTestId('derive-enabled-warehouse-procurement_order_id-region');
    await userEvent.click(sw);
    const dlg = await screen.findByTestId('derive-toggle-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'the region is set by hand');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(saved.reason).toBe('the region is set by hand'));
    expect(saved.rules).toHaveLength(1);
    expect(saved.rules?.[0]?.enabled).toBe(false);
    expect(saved.reason).toBe('the region is set by hand');
  });

  it('says so when no rule exists yet', async () => {
    await signIn('pm');
    renderApp(<LinkDerivePanel />);
    expect(await screen.findByTestId('derive-none')).toBeInTheDocument();
  });
});
