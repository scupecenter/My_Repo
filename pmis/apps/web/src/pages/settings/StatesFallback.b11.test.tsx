import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { CustomWidgets } from './CustomWidgets';
import { FinanceReadersPanel } from './FinanceReadersPanel';
import { TargetPolicyPanel } from './TargetPolicyPanel';

const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));

describe('settings panels: failed read shows the shared error with a retry', () => {
  it('FinanceReadersPanel', async () => {
    boom('/settings/dashboard-finance-readers');
    await signIn('pm');
    render(<FinanceReadersPanel />);
    expect(await screen.findByTestId('dsettings-finance-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('dsettings-finance-loading-error-retry')).toBeInTheDocument();
  });

  it('TargetPolicyPanel', async () => {
    boom('/settings/dashboard-target-policy');
    await signIn('pm');
    render(<TargetPolicyPanel />);
    expect(await screen.findByTestId('dsettings-policy-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('dsettings-policy-loading-error-retry')).toBeInTheDocument();
  });

  it('CustomWidgets', async () => {
    boom('/settings/dashboard/custom-widgets');
    await signIn('pm');
    render(<CustomWidgets addOpen={false} onAddClose={() => {}} />);
    expect(await screen.findByTestId('custom-widgets-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('custom-widgets-loading-error-retry')).toBeInTheDocument();
  });
});
