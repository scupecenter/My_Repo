import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { CustomLinkInput } from './CustomLinkField';
import { FieldValue } from './FieldValue';

/** LNK-20 (contract 0.15.4580): a link custom field in a register record. */
const ID = '33333333-3333-4333-8333-333333333333';
const field = { code: 'po_ref', label_en: 'PO', type: 'link', required: false, is_custom: true, link: { target: 'record', register_key: 'procurement', number_field: 'po_number' } } as never;

function Harness() {
  const [v, setV] = useState<unknown>(null);
  return <><CustomLinkInput id="lk" link={{ target: 'record', register_key: 'procurement', number_field: 'po_number' }} value={v} onChange={setV} /><output data-testid="val">{String(v)}</output></>;
}

describe('link custom field in a register record', () => {
  it('shows the target label as a link', async () => {
    server.use(http.get(`${API_BASE}/custom-links/label`, () => HttpResponse.json({ link: { label: 'Procurement · TRP-001', href: '/registers/procurement/records/' + ID } })));
    await signIn('pm');
    renderApp(<FieldValue f={field} v={ID} testid="lv" />, { route: '/x' });
    await waitFor(() => expect(screen.getByTestId('lv')).toHaveTextContent('Procurement · TRP-001'));
    expect(screen.getByTestId('lv')).toHaveAttribute('href', '/registers/procurement/records/' + ID);
  });
  it('shows the bare id when the target cannot be read', async () => {
    server.use(http.get(`${API_BASE}/custom-links/label`, () => HttpResponse.json({ link: null })));
    await signIn('pm');
    renderApp(<FieldValue f={field} v={ID} testid="lv" />, { route: '/x' });
    await waitFor(() => expect(screen.getByTestId('lv')).toHaveTextContent(ID));
  });
  it('finds the record by number and keeps its id; says so when nothing matches', async () => {
    server.use(
      http.get(`${API_BASE}/custom-links/find`, ({ request }) => {
        const u = new URL(request.url);
        return HttpResponse.json({ link: u.searchParams.get('text') === 'PO-7' && u.searchParams.get('number_field') === 'po_number' ? { id: ID, label: 'Procurement · TRP-001', href: '/x' } : null });
      }),
      http.get(`${API_BASE}/custom-links/label`, () => HttpResponse.json({ link: { label: 'Procurement · TRP-001', href: '/x' } })),
    );
    await signIn('pm');
    renderApp(<Harness />, { route: '/x' });
    const input = await screen.findByTestId('lk-find');
    fireEvent.change(input, { target: { value: 'NOPE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByTestId('lk-notfound')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'PO-7' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('val')).toHaveTextContent(ID));
    expect(await screen.findByTestId('lk-chosen')).toHaveTextContent('TRP-001');
  });
});
