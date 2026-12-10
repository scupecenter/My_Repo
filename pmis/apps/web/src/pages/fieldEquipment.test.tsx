import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// WH-5: the equipment outbox of Field mode. The Equipment tab shows only while the setting "equipment_outbox" is on.
async function field(on: boolean) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, equipment_outbox: on } }, reason: 'Field equipment' } });
}

describe('Field mode equipment outbox', () => {
  it('is off by default: no Equipment tab', async () => {
    await signIn('pm');
    await field(false);
    renderApp(<App />, { route: '/field' });
    expect(await screen.findByTestId('field-tab-queue')).toBeInTheDocument();
    expect(screen.queryByTestId('field-tab-equipment')).not.toBeInTheDocument();
  });

  it('when on, a check-out found by number is queued and sent through the register endpoints', async () => {
    await signIn('pm');
    await field(true);
    const sent: string[] = [];
    server.use(
      http.get('*/registers/tools_equipment/records', () => HttpResponse.json({ items: [{ id: 'r1', data: { equipment_no: 'EQ-001', name: 'Total station' } }], page: { limit: 200, next_cursor: null } })),
      http.get('*/registers/tools_equipment/records/r1/versions', () => HttpResponse.json({ items: [{ id: 'r1', version: 1, state: 'entry', data: {} }] })),
      http.patch('*/registers/tools_equipment/records/r1', async ({ request }) => { sent.push(`patch ${JSON.stringify(((await request.json()) as { data: { equipment_status: string } }).data.equipment_status)}`); return HttpResponse.json({ id: 'r1', version: 2, state: 'entry', data: {} }); }),
      http.post('*/registers/tools_equipment/records/r1/submit', () => { sent.push('submit'); return HttpResponse.json({ id: 'r1', version: 3, state: 'in_review' }); }),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-tab-equipment'));
    await waitFor(async () => { await u.clear(screen.getByTestId('field-equip-code')); await u.type(screen.getByTestId('field-equip-code'), 'EQ-001{Enter}'); expect(screen.getByTestId('field-equip-found')).toBeInTheDocument(); });
    await u.click(screen.getByTestId('field-equip-out'));
    await waitFor(() => expect(sent).toEqual(['patch "InUse"', 'submit']));
  });
});
