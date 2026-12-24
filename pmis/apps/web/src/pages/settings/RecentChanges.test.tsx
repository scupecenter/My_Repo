import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RecentChanges } from './RecentChanges';

/** C2-6: the settings home page's recent-changes list — the last 7 days, excluding my changes, filtered on the server. */
const ROW = { id: 901, at: '2026-12-11T10:00:00Z', actor: { id: '00000000-0000-4000-8000-000000000002', display_name: 'Sara Editor', employee_id: '1002' }, action: 'settings_update', setting: 'ops.limits', reason: 'Board decision', before: { 'session.idle_hours': 8 }, after: { 'session.idle_hours': 4 } };

describe('Recent changes (C2-6)', () => {
  it('shows the last 7 days without my changes, and the filter controls', async () => {
    let lastUrl = '';
    server.use(http.get(`${API_BASE}/settings/changes`, ({ request }) => {
      lastUrl = request.url;
      return HttpResponse.json({ days: 7, exclude_mine: true, section: null, items: [ROW], page: { limit: 50, next_cursor: null } });
    }));
    await signIn('pm');
    renderApp(<RecentChanges />);
    expect(await screen.findByTestId('rc-row-901')).toHaveTextContent('ops.limits');
    expect(screen.getByTestId('rc-row-901')).toHaveTextContent('Board decision');
    expect(screen.getByTestId('rc-days')).toHaveValue('7');
    expect(screen.getByTestId('rc-exclude-mine')).toBeChecked();
    expect(lastUrl).toContain('days=7');
    expect(lastUrl).toContain('exclude_mine=true');
    await userEvent.setup().click(screen.getByTestId('rc-exclude-mine'));
    await waitFor(() => expect(lastUrl).toContain('exclude_mine=false'));
  });

  it('says so when there is no recent change', async () => {
    server.use(http.get(`${API_BASE}/settings/changes`, () => HttpResponse.json({ days: 7, exclude_mine: true, section: null, items: [], page: { limit: 50, next_cursor: null } })));
    await signIn('pm');
    renderApp(<RecentChanges />);
    expect(await screen.findByTestId('rc-empty')).toBeInTheDocument();
  });
});
