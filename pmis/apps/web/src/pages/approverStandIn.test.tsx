import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';
import { Delegation } from './Delegation';

/** Item 10: the stand-in prompt on Approvals. It presets nothing and opens the existing grant dialog. */
const waiting = (n: number) => server.use(http.get(`${API_BASE}/approvals`, () => HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null, total: n }, counts: { total: n, filtered: n } })));
const page = () => renderApp(<Routes><Route path="/approvals" element={<Approvals />} /><Route path="/admin/delegation" element={<Delegation />} /></Routes>, { route: '/approvals' });

describe('the approver stand-in prompt', () => {
  beforeEach(() => localStorage.clear());
  it('shows for an admin with waiting items, opens the grant dialog and can be dismissed for the day', async () => {
    await signIn('pm'); waiting(3);
    page();
    expect(await screen.findByTestId('standin-prompt')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('standin-dismiss'));
    expect(screen.queryByTestId('standin-prompt')).toBeNull();
  });
  it('opens the delegation grant dialog from the link', async () => {
    await signIn('pm'); waiting(2);
    page();
    await userEvent.click(await screen.findByTestId('standin-open'));
    await waitFor(() => expect(screen.getByTestId('deleg-rights')).toBeInTheDocument());
  });
  it('names the suggested stand-in on the waiting row (E10, batch 5)', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('approval-standin-10000000-0000-4000-8000-000000000001-60000000-0000-4000-8000-000000000006')).toHaveTextContent('Test Engineer One');
    await userEvent.click(screen.getByTestId('approval-open-10000000-0000-4000-8000-000000000001'));
    expect(await screen.findByTestId('approval-standins')).toHaveTextContent('Test PM One');
  });
  it('is not shown with nothing waiting', async () => {
    await signIn('pm'); waiting(0);
    page();
    await screen.findByTestId('page-approvals');
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByTestId('standin-prompt')).toBeNull();
  });
});
