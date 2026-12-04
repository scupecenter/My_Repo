import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DashEmptyStateSettings } from './DashEmptyStateSettings'
import { ExpiryRadar } from './ExpiryRadar'

const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
const hang = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => new Promise<Response>(() => undefined)));

describe('a read that has not finished shows the shared loading line, and a failed read shows an alert (with a retry where the screen offers one)', () => {
  it('DashEmptyStateSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashEmptyStateSettings />);
    expect(await screen.findByTestId('des-loading')).toHaveAttribute('role', 'status');
  });

  it('DashEmptyStateSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashEmptyStateSettings />);
    expect(await screen.findByTestId('des-error')).toHaveAttribute('role', 'alert');
  });

  it('ExpiryRadar: pending', async () => {
    hang('/settings/expiry-radar');
    await signIn('pm');
    render(<ExpiryRadar />);
    expect(await screen.findByTestId('expr-loading')).toHaveAttribute('role', 'status');
  });

  it('ExpiryRadar: failed', async () => {
    boom('/settings/expiry-radar');
    await signIn('pm');
    render(<ExpiryRadar />);
    expect(await screen.findByTestId('radar-error')).toHaveAttribute('role', 'alert');
  });
});
