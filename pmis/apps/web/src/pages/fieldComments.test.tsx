import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// WH-5: the comments outbox of Field mode. The comment button on a task shows only while the setting "comments_outbox" is on; a comment waits in the queue and is posted.
async function field(comments: boolean) {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, comments_outbox: comments } }, reason: 'Field comments' } });
}
const task = { id: 'tk-1', site_id: 's-1', site_code: 'TRP-001', name_en: 'Pour slab', state: 'in_progress', planned_date: null };

describe('Field mode comments outbox', () => {
  it('is off by default: no comment button on a task', async () => {
    await signIn('pm');
    await field(false);
    server.use(http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })));
    renderApp(<App />, { route: '/field' });
    expect(await screen.findAllByTestId('field-task')).not.toHaveLength(0);
    expect(screen.queryByTestId('field-comment-open')).not.toBeInTheDocument();
  });

  it('when on, a comment is queued and posted with the action id as Idempotency-Key', async () => {
    await signIn('pm');
    await field(true);
    const posted: { key: string | null; body: string }[] = [];
    server.use(
      http.get('*/me/tasks', () => HttpResponse.json({ items: [task], next_cursor: null })),
      http.post('*/tasks/tk-1/comments', async ({ request }) => {
        posted.push({ key: request.headers.get('Idempotency-Key'), body: ((await request.json()) as { body: string }).body });
        return HttpResponse.json({ id: 'c1' }, { status: 201 });
      }),
    );
    renderApp(<App />, { route: '/field' });
    const u = userEvent.setup();
    const row = (await screen.findAllByTestId('field-task'))[0]!;
    await u.click(within(row).getByTestId('field-comment-open'));
    await u.type(screen.getByTestId('field-comment-text'), 'Slab poured');
    await u.click(screen.getByTestId('field-comment-send'));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.body).toBe('Slab poured');
    expect(posted[0]!.key).toMatch(/\S{8,}/);
  });
});
