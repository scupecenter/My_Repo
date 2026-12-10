import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { useRegisterRecords } from '@/api/registers';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Registers, Columns, the page-size card (0.15.4070, SET-DEEP-21): default 100, save with a reason, the lists page with it. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/columns' });

function RecordsProbe() {
  const q = useRegisterRecords('procurement', { q: '', region_id: '', state: '', record_type: '' });
  return <div data-testid="probe">{q.data ? String(q.data.pages[0]?.items.length) : 'pending'}</div>;
}

describe('Settings, register page size', () => {
  it('shows the default 100', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('rps-input')).toHaveValue(100);
  });

  it('saves a new size through the reason dialog', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    const input = await screen.findByTestId('rps-input');
    await u.clear(input);
    await u.type(input, '250');
    await u.click(screen.getByTestId('rps-save'));
    await u.type(await screen.findByTestId('rps-dialog-reason'), 'Wider pages for the review');
    await u.click(screen.getByTestId('rps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('rps-input')).toHaveValue(250));
  });

  it('a size outside 10 to 500 is refused at /page_size', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    const input = await screen.findByTestId('rps-input');
    await u.clear(input);
    await u.type(input, '5');
    await u.click(screen.getByTestId('rps-save'));
    await u.type(await screen.findByTestId('rps-dialog-reason'), 'Trying a tiny page');
    await u.click(screen.getByTestId('rps-dialog-submit'));
    expect(await screen.findByTestId('err-page_size')).toHaveAttribute('role', 'alert');
  });

  it('the record lists fetch with the saved page size', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-page-size`, () =>
      HttpResponse.json({ page_size: 25, version: 3, updated_at: '2026-12-03T00:00:00Z' })));
    let seen = '';
    server.use(http.get(`${API_BASE}/registers/procurement/records`, ({ request }) => {
      seen = new URL(request.url).searchParams.get('limit') ?? '';
      return HttpResponse.json({ items: [], page: { next_cursor: null } });
    }));
    renderApp(<RecordsProbe />);
    await waitFor(() => expect(seen).toBe('25'));
  });
});
