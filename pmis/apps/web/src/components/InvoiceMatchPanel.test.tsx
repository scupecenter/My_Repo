import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { InvoiceMatch } from '@/api/financeHub';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { InvoiceMatchPanel } from './InvoiceMatchPanel';

/** I1: the match panel in the invoice form shows the four figures and the verdict. */
const m = (over: Partial<InvoiceMatch> = {}): InvoiceMatch => ({ state: 'over_billed', mode: 'warn', tolerance_pct: 5, order_id: 'o1', po_wo_no: 'PO-100', ordered_value: 1000, received_value: 800, invoiced_before: 600, this_invoice: 300, over_billed_by: 100, ...over });

describe('InvoiceMatchPanel', () => {
  it('shows the figures and the over-billed verdict', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/finance-hub/invoice-match/e1`, () => HttpResponse.json(m())));
    renderApp(<InvoiceMatchPanel entityId="e1" />);
    expect(await screen.findByTestId('invoice-match-state')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-match-before')).toHaveTextContent('600');
    expect(screen.getByTestId('invoice-match-over')).toBeInTheDocument();
  });
  it('shows nothing when the invoice is not visible', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/finance-hub/invoice-match/e2`, () => HttpResponse.json(m({ state: 'not_visible' }))));
    renderApp(<InvoiceMatchPanel entityId="e2" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('invoice-match')).toBeNull();
  });
});
