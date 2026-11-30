import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RejectDialog } from './RejectDialog';
import { RelatedRecords } from './RelatedRecords';

describe('RelatedRecords merge follow (R3-18)', () => {
  it('shows a merged survivor and one generic entry for a link that does not resolve', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/issues/e9/related`, () => HttpResponse.json({ groups: [
      { direction: 'to', register_key: 'procurement', field: 'procurement_order_id', items: [{ entity_id: 'p2', record_id: 'r2', state: 'merged', title: 'PO-8', merged_from_entity_id: 'p1' }] },
      { direction: 'to', register_key: 'risks', field: 'risk_entity_id', items: [], no_access: true },
    ] })));
    renderApp(<RelatedRecords registerKey="issues" entityId="e9" />);
    expect(await screen.findByTestId('reg-related-merged')).toHaveTextContent('Merged duplicate');
    expect(screen.getByTestId('reg-related-noaccess')).toHaveTextContent('not available');
    expect(screen.getByTestId('reg-section-related')).not.toHaveTextContent('p1');
  });
});

describe('RejectDialog notice (void warning)', () => {
  it('shows the notice only when one is given', async () => {
    renderApp(<RejectDialog open title="Void" notice="2 records link here" onClose={() => undefined} onSend={() => undefined} />);
    expect(await screen.findByTestId('reject-notice')).toHaveTextContent('2 records link here');
  });
});
