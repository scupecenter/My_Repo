import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { OrderChain } from './P4cPanels';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const node = (n: number, register_key: string, title: string, depth: number) => ({ register_key, entity_id: id(n), record_id: id(n + 100), record_type: null, state: 'approved', site_id: null, title, depth });

describe('LNK-S3 order chain panel', () => {
  it('lists the linked records by steps from the order and says when the walk was capped', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/procurement/${id(1)}/chain`, () => HttpResponse.json({
      root: { register_key: 'procurement', entity_id: id(1) },
      nodes: [node(1, 'procurement', 'PO-1', 0), node(2, 'warehouse', 'RN-7', 1), node(3, 'invoices', 'INV-9', 2)],
      edges: [
        { from: { register_key: 'warehouse', entity_id: id(2) }, to: { register_key: 'procurement', entity_id: id(1) }, field: 'procurement_order_id', direction: 'to' },
        { from: { register_key: 'invoices', entity_id: id(3) }, to: { register_key: 'warehouse', entity_id: id(2) }, field: 'closing_rn_id', direction: 'to' },
      ],
      capped: true,
      capped_reason: 'time',
    })));
    renderApp(<OrderChain entityId={id(1)} />);
    expect(await screen.findByTestId(`reg-chain-warehouse-${id(2)}`)).toHaveTextContent('RN-7');
    expect(screen.getByTestId(`reg-chain-invoices-${id(3)}`)).toHaveTextContent('INV-9');
    expect(screen.queryByText('PO-1')).toBeNull();
    expect(screen.getByTestId('reg-chain-capped')).toHaveTextContent('read or time limit');
  });
  it('says nothing is linked when only the order is in the chain', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/procurement/${id(1)}/chain`, () => HttpResponse.json({ root: { register_key: 'procurement', entity_id: id(1) }, nodes: [node(1, 'procurement', 'PO-1', 0)], edges: [], capped: false })));
    renderApp(<OrderChain entityId={id(1)} />);
    expect(await screen.findByTestId('reg-chain-empty')).toBeInTheDocument();
  });
});
