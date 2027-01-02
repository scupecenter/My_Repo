import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { MyWork } from './MyWork';

describe('UX-2 My Work bulk', () => {
  it('selects tasks, shows the bulk bar and sends one existing task call per task', async () => {
    await signIn('pm');
    const u = userEvent.setup({ pointerEventsCheck: 0 });
    const hits: string[] = [];
    server.use(http.post('*/tasks/:id/claim', ({ params }) => { hits.push(String(params.id)); return HttpResponse.json({ task: {} }); }));
    renderApp(<MyWork />, { route: '/my-work', locale: 'en' });
    await screen.findByTestId('my-work-table');
    const boxes = await screen.findAllByTestId(/^mywork-check-/);
    expect(boxes.length).toBeGreaterThan(1);
    expect(screen.queryByTestId('mywork-bulk-bar')).toBeNull();
    await u.click(boxes[0]!); await u.click(boxes[1]!);
    expect(await screen.findByTestId('mywork-bulk-count')).toBeTruthy();
    // ticking a row must not open the task drawer (its overlay would block the bar)
    expect(screen.queryByRole('dialog')).toBeNull();
    await pickSelect(u, screen.getByTestId('mywork-bulk-op'), 'claim');
    await u.click(screen.getByTestId('mywork-bulk-status'));
    await waitFor(() => expect(hits.length).toBe(2));
    await waitFor(() => expect(screen.queryByTestId('mywork-bulk-bar')).toBeNull());
  }, 30_000);
});
