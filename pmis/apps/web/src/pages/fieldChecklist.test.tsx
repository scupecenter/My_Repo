import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// WH-5: the checklist outbox of Field mode. The checklist button on a task shows only while the setting "checklist_outbox" is on; a tick waits in the queue and is sent.
async function field(on: boolean) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, checklist_outbox: on } }, reason: 'field checklist test' } });
}
const task = { id: 'tk-1', site_id: 's-1', site_code: 'TRP-001', name_en: 'Pour slab', state: 'in_progress', planned_date: null };
const list = { task_id: 'tk-1', can_edit: true, done: 0, total: 2, items: [{ id: 'i-1', position: 1, label: 'Rebar checked', done: false, done_by: null, done_at: null }, { id: 'i-2', position: 2, label: 'Formwork checked', done: false, done_by: null, done_at: null }] };

describe('Field mode checklist outbox', () => {
  it('is off by default: no checklist button on a task', async () => {
    await signIn('pm');
    await field(false);
    server.use(http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })));
    renderApp(<App />, { route: '/field' });
    expect(await screen.findAllByTestId('field-task')).not.toHaveLength(0);
    expect(screen.queryByTestId('field-checklist-open')).not.toBeInTheDocument();
  });

  it('when on, a tick is queued and sent to the item with PATCH {done: true}', async () => {
    await signIn('pm');
    await field(true);
    const sent: { url: string; body: unknown }[] = [];
    server.use(
      http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })),
      http.get('*/tasks/tk-1/checklist', () => HttpResponse.json(list)),
      http.patch('*/tasks/tk-1/checklist/:item', async ({ request, params }) => {
        sent.push({ url: String(params.item), body: await request.json() });
        return HttpResponse.json({ ...list.items[0], done: true });
      }),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    const row = (await screen.findAllByTestId('field-task'))[0]!;
    await u.click(within(row).getByTestId('field-checklist-open'));
    const boxes = await within(row).findAllByTestId('field-checklist-item');
    expect(boxes).toHaveLength(2);
    await u.click(boxes[0]!);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: 'i-1', body: { done: true } });
  });
});
