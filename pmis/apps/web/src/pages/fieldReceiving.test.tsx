import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// WH-5: the receiving outbox of Field mode. The Receive tab shows only while the setting "receiving_outbox" is on; a receipt waits in the queue and is posted.
async function field(receiving: boolean) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, receiving_outbox: receiving } }, reason: 'Field receiving' } });
}

describe('Field mode receiving outbox', () => {
  it('is off by default: no Receive tab', async () => {
    await signIn('pm');
    await field(false);
    renderApp(<App />, { route: '/field' });
    expect(await screen.findByTestId('field-tab-queue')).toBeInTheDocument();
    expect(screen.queryByTestId('field-tab-receive')).not.toBeInTheDocument();
  });

  it('when on, a receipt is queued and posted as a pl document naming the order', async () => {
    await signIn('pm');
    await field(true);
    const posted: { key: string | null; body: Record<string, unknown> }[] = [];
    server.use(
      http.get('*/warehouse/items', () => HttpResponse.json({ items: [{ id: 'i-1', code: 'TW-100', name: 'Tower' }] })),
      http.get('*/registers/warehouse/order-options', () => HttpResponse.json({ items: [{ entity_id: 'o-1', record_id: 'r-1', po_wo_no: 'PO-9', scope: 'Cabling' }] })),
      http.post('*/warehouse/movements', async ({ request }) => {
        posted.push({ key: request.headers.get('Idempotency-Key'), body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ id: 'm1' }, { status: 201 });
      }),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-tab-receive'));
    await waitFor(() => expect(screen.getByTestId('field-receive-order').querySelectorAll('option').length).toBe(2));
    await u.selectOptions(screen.getByTestId('field-receive-order'), 'o-1');
    await u.type(screen.getByTestId('field-receive-code'), 'TW-100{Enter}');
    await waitFor(() => expect(screen.getAllByTestId('field-receive-line')).toHaveLength(1));
    await u.click(screen.getByTestId('field-receive-save'));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.body).toEqual({ record_type: 'pl', procurement_order_id: 'o-1', lines: [{ item_id: 'i-1', qty: 1 }] });
    expect(posted[0]!.key).toMatch(/\S{8,}/);
  });
});
