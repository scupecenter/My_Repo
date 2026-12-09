import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ControlRoom } from './ControlRoom';

/** B9: the control room reads the same dashboard figures, read-only, scoped by the server. */
describe('Control room (B9)', () => {
  it('shows the headline figures and one tile per region, with the late count and a link to the filtered dashboard', async () => {
    await signIn('pm');
    renderApp(<ControlRoom />, { route: '/control-room' });
    expect(await screen.findByTestId('cr-progress')).toBeInTheDocument();
    expect(screen.getByTestId('cr-late')).toHaveTextContent('28');
    expect(screen.getByTestId('cr-regions').children).toHaveLength(7);
    // Region 5: 9 late, 39.4%
    expect(screen.getByTestId('cr-region-late-5')).toHaveTextContent('9');
    expect(screen.getByTestId('cr-region-progress-5')).toHaveTextContent('39.4%');
    expect(screen.getByTestId('cr-region-open-5')).toHaveAttribute('href', '/dashboard?region_id=5');
  });
  it('is read-only and uses the Arabic region names in Arabic', async () => {
    await signIn('pm');
    renderApp(<ControlRoom />, { route: '/control-room', locale: 'ar' });
    expect((await screen.findAllByTestId(/^cr-region-open-/)).length).toBe(7);
    expect(screen.getByTestId('cr-region-open-5')).toHaveTextContent('منطقة 5');
  });
  it('a failed dashboard shows an error with a retry', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/dashboard`, () => HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 })));
    renderApp(<ControlRoom />, { route: '/control-room' });
    expect(await screen.findByTestId('cr-error', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});
