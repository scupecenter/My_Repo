import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';
import { ArchiveList } from './library/Archive';

// L-A1 batch 2: the Related records panel on Library > Archive rows (button, reads only when opened) and in the Approvals detail (inline, hidden when empty).
const group = { group: 'task', register_key: null, count: 1, truncated: false, items: [{ id: 't9', title: 'A1 Survey', state: null, href: '/sites/s1?task=t9' }] };
const calls: string[] = [];
const related = (groups: unknown[]) => server.use(http.get(`${API_BASE}/entities/:kind/:id/related`, ({ params }) => { calls.push(`${String(params.kind)}`); return HttpResponse.json({ groups }); }));

describe('Related records panel, batch 2 placements', () => {
  it('Approvals detail shows the panel for the task kind and hides it when nothing is linked', async () => {
    calls.length = 0;
    related([group]);
    await signIn('reviewer');
    const { unmount } = renderApp(<Approvals />, { route: '/approvals' });
    await userEvent.click((await screen.findAllByTestId(/^approval-open-/))[0]!);
    expect(await screen.findByTestId('entity-related-task')).toHaveTextContent('A1 Survey');
    expect(calls).toContain('task');
    unmount();
    related([]);
    renderApp(<Approvals />, { route: '/approvals' });
    await userEvent.click((await screen.findAllByTestId(/^approval-open-/))[0]!);
    await screen.findByTestId('approval-holders');
    await waitFor(() => expect(screen.queryByTestId('entity-related-task')).toBeNull());
  });

  it('Library Archive rows get the Related button: nothing is read until it is opened, then the document panel lists the groups', async () => {
    calls.length = 0;
    related([group]);
    await signIn('pm');
    renderApp(<Routes><Route path="/library/archive/:docCode" element={<ArchiveList />} /></Routes>, { route: '/library/archive/A1' });
    const btn = (await screen.findAllByTestId(/^lib-row-related-/))[0]!;
    expect(calls).toEqual([]);
    await userEvent.click(btn);
    expect(await screen.findByTestId('entity-related-document')).toHaveTextContent('A1 Survey');
    expect(calls).toEqual(['document']);
  });
});
