import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { OtherReminders } from './OtherReminders';

const paths = ['/settings/contractor-rules', '/settings/calendar/reminder-days'];
const render = () => renderApp(<Routes><Route path="/x" element={<OtherReminders />} /></Routes>, { route: '/x' });

describe('OtherReminders reads two settings', () => {
  it('shows the shared loading line while neither has answered', async () => {
    for (const p of paths) server.use(http.get(`${API_BASE}${p}`, () => new Promise<Response>(() => undefined)));
    await signIn('pm');
    render();
    expect(await screen.findByTestId('otherrem-loading')).toHaveAttribute('role', 'status');
  });

  it('shows the shared error with a retry when both reads fail', async () => {
    for (const p of paths) server.use(http.get(`${API_BASE}${p}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
    await signIn('pm');
    render();
    expect(await screen.findByTestId('otherrem-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('otherrem-loading-error-retry')).toBeInTheDocument();
  });
});
