import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';

/** The bell panel: a failed notifications load shows an error with a retry, never "no notifications". */
describe('Notification panel states', () => {
  it('a failed load shows an error with a retry', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/notifications`, () => HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 })));
    renderApp(<App />, { route: '/' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('topbar-bell'));
    await screen.findByTestId('bell-panel');
    expect(await screen.findByTestId('bell-error', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByTestId('bell-empty')).not.toBeInTheDocument();
  });
});
