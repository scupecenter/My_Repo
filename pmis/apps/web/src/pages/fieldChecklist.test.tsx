import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import i18n from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// Field mode checklist ticks (queue kind checklist_tick): the checklist button on a task shows only while the kind is on; a tick waits in the queue, shows
// the state it will have, and is sent to the item.
async function field(kinds: string[]) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, queue_kinds: kinds } }, reason: 'field checklist test' } });
}
const task = { id: 'tk-1', site_id: 's-1', site_code: 'TRP-001', name_en: 'Pour slab', state: 'in_progress', planned_date: null };
const item = (id: string, label: string, done = false) => ({ id, position: 1, label, done, done_by: null, done_at: null });
const list = (canEdit: boolean) => ({ data: { task_id: 'tk-1', can_edit: canEdit, done: 0, total: 2, items: [item('i-1', 'Rebar checked'), item('i-2', 'Formwork checked', true)] } });

afterEach(async () => { await i18n.changeLanguage('en'); });

describe('Field mode checklist ticks', () => {
  it('is off by default: no checklist button on a task', async () => {
    await signIn('pm');
    await field([]);
    server.use(http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })));
    renderApp(<App />, { route: '/field' });
    expect(await screen.findAllByTestId('field-task')).not.toHaveLength(0);
    expect(screen.queryByTestId('field-cl-open-tk-1')).not.toBeInTheDocument();
  });

  it('when on, a tick is queued, shows its new state and is sent to the item with PATCH {done: true}', async () => {
    await signIn('pm');
    await field(['checklist_tick']);
    const sent: { item: string; body: unknown }[] = [];
    server.use(
      http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })),
      http.get('*/tasks/tk-1/checklist', () => HttpResponse.json(list(true).data)),
      http.patch('*/tasks/tk-1/checklist/:item', async ({ request, params }) => {
        sent.push({ item: String(params.item), body: await request.json() });
        return HttpResponse.json(item('i-1', 'Rebar checked', true));
      }),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-cl-open-tk-1'));
    const box = (await screen.findByTestId('field-cl-tick-i-1')) as HTMLInputElement;
    expect(within(screen.getByTestId('field-cl')).getByText(/Checklist: 1 of 2 done/)).toBeInTheDocument();
    await u.click(box);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ item: 'i-1', body: { done: true } });
  });

  it('is read only when the person cannot edit the checklist', async () => {
    await signIn('pm');
    await field(['checklist_tick']);
    server.use(
      http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })),
      http.get('*/tasks/tk-1/checklist', () => HttpResponse.json(list(false).data)),
    );
    renderApp(<App />, { route: '/field' });
    await userEvent.setup().click(await screen.findByTestId('field-cl-open-tk-1'));
    expect(await screen.findByTestId('field-cl-tick-i-1')).toBeDisabled();
    expect(screen.getByText('You cannot change this checklist.')).toBeInTheDocument();
  });

  it('speaks Arabic', async () => {
    await signIn('pm');
    await field(['checklist_tick']);
    server.use(
      http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })),
      http.get('*/tasks/tk-1/checklist', () => HttpResponse.json(list(true).data)),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('field-cl-open-tk-1'));
    await screen.findByTestId('field-cl-tick-i-1');
    await i18n.changeLanguage('ar');
    expect(await screen.findByText(/قائمة التحقق: تم 1 من 2/)).toBeInTheDocument();
  });
});
