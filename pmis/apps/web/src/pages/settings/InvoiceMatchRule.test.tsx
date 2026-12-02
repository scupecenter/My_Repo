import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { InvoiceMatchRuleSettings } from '@/api/invoiceMatchRule';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { InvoiceMatchRuleSettingsCard } from './InvoiceMatchRuleSettings';

/** ENG-22: the invoice match rule switch. Off by default; a save needs a reason. */
const cfg = (over: Partial<InvoiceMatchRuleSettings> = {}): InvoiceMatchRuleSettings => ({ block_approval: false, updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings > Screens > Finance hub invoice match rule', () => {
  it('is off by default and saves a change with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/finance-hub/invoice-match-rule/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/finance-hub/invoice-match-rule/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ block_approval: true, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<InvoiceMatchRuleSettingsCard />);
    expect(await screen.findByTestId('cb-block-approval')).not.toBeChecked();
    await u.click(screen.getByTestId('cb-block-approval'));
    await u.click(screen.getByTestId('cb-save'));
    await u.type(await screen.findByTestId('cb-dialog-reason'), 'same baseline');
    await u.click(screen.getByTestId('cb-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { block_approval: true, reason: 'same baseline' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/finance-hub/invoice-match-rule/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<InvoiceMatchRuleSettingsCard />);
    expect(await screen.findByTestId('cb-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('cb-block-approval')).toBeDisabled();
  });
});
