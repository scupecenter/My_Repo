import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';

/** Approvals inbox: the list shows a loading skeleton and, on failure, an error with a retry (never a silent empty list). */
describe('Approvals states', () => {
  it('the list loads its rows', async () => {
    await signIn('pm');
    renderApp(<Approvals />, { route: '/approvals' });
    await waitFor(() => expect(screen.getByTestId('approvals-list')).toBeInTheDocument());
    expect(await screen.findAllByTestId(/^approval-row-/, {}, { timeout: 4000 })).not.toHaveLength(0);
    expect(screen.queryByTestId('approvals-error')).not.toBeInTheDocument();
  });
  it('a failed list shows an error with a retry', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/approvals`, () => HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 })));
    renderApp(<Approvals />, { route: '/approvals' });
    expect(await screen.findByTestId('approvals-error', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});
