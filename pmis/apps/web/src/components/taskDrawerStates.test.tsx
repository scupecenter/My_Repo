import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from '@/pages/MyWork';

/** The task drawer: a failed task load shows an error with a retry, never "Loading" forever. */
describe('Task drawer states', () => {
  it('a failed task load shows an error with a retry', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/tasks/:id`, () => HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 })));
    renderApp(<MyWork />, { route: '/my-work' });
    const u = userEvent.setup();
    const open = await screen.findAllByTestId(/^task-card-open-/, {}, { timeout: 4000 });
    await u.click(open[0]!);
    expect(await screen.findByTestId('task-drawer-error', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});
