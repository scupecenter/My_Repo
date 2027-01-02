import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import i18n from '@/i18n';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// Field mode checklist (WH-5 kind 5): the Tasks tab shows a checklist button per task while the kind is on, a tick waits in the
// queue and is sent as PATCH {done:true}, the list is read-only without the edit right, and the block speaks Arabic.

async function enableFieldMode(kinds?: string[]) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, ...(kinds ? { queue_kinds: kinds } : {}) } }, reason: 'Field mode on for the test' } });
}

async function firstTaskId(): Promise<string> {
  await screen.findByTestId('field-tasks');
  await waitFor(() => { expect(document.querySelector('[data-testid^="field-cl-open-"]')).toBeTruthy(); });
  return document.querySelector('[data-testid^="field-cl-open-"]')!.getAttribute('data-testid')!.slice('field-cl-open-'.length);
}

afterEach(async () => { await i18n.changeLanguage('en'); });

describe('Field mode checklist (queue kind 5)', () => {
  it('hides the checklist button when the kind is off', async () => {
    await signIn('pm');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    await screen.findByTestId('field-tasks');
    await waitFor(() => { expect(document.querySelector('[data-testid^="field-task"]')).toBeTruthy(); });
    expect(document.querySelector('[data-testid^="field-cl-open-"]')).toBeNull();
  });

  it('shows the new state of a queued tick and sends PATCH {done:true}', async () => {
    await signIn('pm');
    await enableFieldMode(['checklist_tick']);
    renderApp(<App />, { route: '/field' });
    const taskId = await firstTaskId();
    const item = await api.post<{ id: string }>(`/tasks/${taskId}/checklist`, { body: { label: 'Torque checked' } });
    const patched: unknown[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    server.use(http.patch(`http://localhost/api/v1/tasks/${taskId}/checklist/:iid`, async ({ request, params }) => {
      patched.push(await request.json());
      await gate;
      return HttpResponse.json({ id: params.iid, position: 0, label: 'Torque checked', done: true, done_by: null, done_at: null });
    }));
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`field-cl-open-${taskId}`));
    const box = await screen.findByTestId(`field-cl-tick-${item.id}`);
    await u.click(box);
    // the queued tick shows the new state at once, before the send lands
    await waitFor(() => expect(patched).toEqual([{ done: true }]));
    expect(box).toBeChecked();
    release();
    await waitFor(() => expect(box).not.toBeDisabled());
  });

  it('is read-only without the edit right', async () => {
    await signIn('pm');
    await enableFieldMode(['checklist_tick']);
    renderApp(<App />, { route: '/field' });
    const taskId = await firstTaskId();
    const item = await api.post<{ id: string }>(`/tasks/${taskId}/checklist`, { body: { label: 'Torque checked' } });
    server.use(http.get(`http://localhost/api/v1/tasks/${taskId}/checklist`, () =>
      HttpResponse.json({ task_id: taskId, can_edit: false, done: 0, total: 1, items: [{ id: item.id, position: 0, label: 'Torque checked', done: false, done_by: null, done_at: null }] })));
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`field-cl-open-${taskId}`));
    const box = await screen.findByTestId(`field-cl-tick-${item.id}`);
    expect(box).toBeDisabled();
    expect(screen.getByText(i18n.t('field.cl_read_only'))).toBeInTheDocument();
  });

  it('speaks Arabic', async () => {
    await signIn('pm');
    await enableFieldMode(['checklist_tick']);
    renderApp(<App />, { route: '/field' });
    const taskId = await firstTaskId();
    await api.post(`/tasks/${taskId}/checklist`, { body: { label: 'Torque checked' } });
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`field-cl-open-${taskId}`));
    await screen.findByTestId('field-cl');
    await i18n.changeLanguage('ar');
    await waitFor(() => expect(screen.getByTestId('field-cl-count')).toHaveTextContent('قائمة التحقق: تم 0 من 1'));
  });
});
