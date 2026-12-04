import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';
import { ArchiveList } from './library/Archive';

/** L-A1 batch 2: the Related records panel in the two places that had no path to it - the Library Archive rows (button, reads on open)
 *  and the Approvals detail (inline). Same endpoint, same component. */
const related = (kind: string) =>
  server.use(http.get(`${API_BASE}/entities/${kind}/:id/related`, () =>
    HttpResponse.json({ groups: [{ group: 'task', register_key: null, count: 1, truncated: false, items: [{ id: 't1', title: 'A1 Survey', state: 'open', href: '/sites/s1?task=t1' }] }] })));

describe('L-A1 batch 2 placements', () => {
  it('Library > Archive rows gain the Related button, which reads only when opened', async () => {
    await signIn('pm'); related('document');
    renderApp(<Routes><Route path="/library/archive/:docCode" element={<ArchiveList />} /></Routes>, { route: '/library/archive/A1' });
    const btn = await screen.findByTestId('lib-row-related-S:7c1b0000-0000-4000-8000-000000000001');
    await userEvent.click(btn);
    expect(await screen.findByTestId('lib-row-related-S:7c1b0000-0000-4000-8000-000000000001-dialog')).toBeInTheDocument();
    expect(await screen.findByTestId('entity-related-group-task')).toHaveTextContent('A1 Survey');
  });
  it('the Approvals detail shows the related records of its task inline', async () => {
    await signIn('pm'); related('task');
    renderApp(<Routes><Route path="/approvals" element={<Approvals />} /></Routes>, { route: '/approvals' });
    const open = await screen.findAllByTestId(/^approval-open-/);
    await userEvent.click(open[0]!);
    expect(await screen.findByTestId('entity-related-task')).toHaveTextContent('A1 Survey');
  });
});
