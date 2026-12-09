import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { CustomRegisters } from './CustomRegisters'
import { DashPrintSettings } from './DashPrintSettings'
import { DashboardScreenSettings } from './DashboardScreenSettings'


const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
const hang = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => new Promise<Response>(() => undefined)));

describe('a read that has not finished shows the shared loading line, and a failed read shows an alert (with a retry where the screen offers one)', () => {
  it('CustomRegisters: pending', async () => {
    hang('/custom-registers');
    await signIn('pm');
    render(<CustomRegisters />);
    expect(await screen.findByTestId('custreg-loading')).toHaveAttribute('role', 'status');
  });

  it('CustomRegisters: failed', async () => {
    boom('/custom-registers');
    await signIn('pm');
    render(<CustomRegisters />);
    expect(await screen.findByTestId('custreg-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('custreg-loading-error-retry')).toBeInTheDocument();
  });

  it('DashPrintSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashPrintSettings />);
    expect(await screen.findByTestId('dpr-loading')).toHaveAttribute('role', 'status');
  });

  it('DashPrintSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashPrintSettings />);
    expect(await screen.findByTestId('dpr-error')).toHaveAttribute('role', 'alert');
  });

  it('DashboardScreenSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashboardScreenSettings />);
    expect(await screen.findByTestId('dsc-loading')).toHaveAttribute('role', 'status');
  });

  it('DashboardScreenSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashboardScreenSettings />);
    expect(await screen.findByTestId('dsc-error')).toHaveAttribute('role', 'alert');
  });
});
