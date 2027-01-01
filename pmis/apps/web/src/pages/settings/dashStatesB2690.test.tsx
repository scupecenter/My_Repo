import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DashCompareAllSettings } from './DashCompareAllSettings'
import { DashDefaultFilterSettings } from './DashDefaultFilterSettings'
import { DashKeyboardSettings } from './DashKeyboardSettings'
import { DashNumberFormatSettings } from './DashNumberFormatSettings'


const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
const hang = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => new Promise<Response>(() => undefined)));

describe('a read that has not finished shows the shared loading line, and a failed read shows an alert (with a retry where the screen offers one)', () => {
  it('DashCompareAllSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashCompareAllSettings />);
    expect(await screen.findByTestId('dca-loading')).toHaveAttribute('role', 'status');
  });

  it('DashCompareAllSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashCompareAllSettings />);
    expect(await screen.findByTestId('dca-error')).toHaveAttribute('role', 'alert');
  });

  it('DashDefaultFilterSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashDefaultFilterSettings />);
    expect(await screen.findByTestId('ddf-loading')).toHaveAttribute('role', 'status');
  });

  it('DashDefaultFilterSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashDefaultFilterSettings />);
    expect(await screen.findByTestId('ddf-error')).toHaveAttribute('role', 'alert');
  });

  it('DashKeyboardSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashKeyboardSettings />);
    expect(await screen.findByTestId('dkb-loading')).toHaveAttribute('role', 'status');
  });

  it('DashKeyboardSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashKeyboardSettings />);
    expect(await screen.findByTestId('dkb-error')).toHaveAttribute('role', 'alert');
  });

  it('DashNumberFormatSettings: pending', async () => {
    hang('/settings/ui-features');
    await signIn('pm');
    render(<DashNumberFormatSettings />);
    expect(await screen.findByTestId('dnf-loading')).toHaveAttribute('role', 'status');
  });

  it('DashNumberFormatSettings: failed', async () => {
    boom('/settings/ui-features');
    await signIn('pm');
    render(<DashNumberFormatSettings />);
    expect(await screen.findByTestId('dnf-error')).toHaveAttribute('role', 'alert');
  });
});
