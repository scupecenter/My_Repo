import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { PinnedViewsCard } from './dashboardPins';
import { MaterialsFlowTab } from './WarehouseFlow';
import { CustomRegistersHub } from './CustomRegistersHub';
import { CustomRegisters } from './settings/CustomRegisters';

const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));

describe('failed reads show the shared error with a retry', () => {
  it('Pinned views card', async () => {
    boom('/me/home-pins');
    await signIn('pm');
    render(<PinnedViewsCard />);
    expect(await screen.findByTestId('dash-pins-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('dash-pins-loading-error-retry')).toBeInTheDocument();
  });

  it('Materials flow tab', async () => {
    boom('/warehouse/materials-flow');
    await signIn('pm');
    render(<MaterialsFlowTab />);
    expect(await screen.findByTestId('wh-flow-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('wh-flow-error-retry')).toBeInTheDocument();
  });

  it('Custom registers hub', async () => {
    boom('/registers');
    await signIn('pm');
    render(<CustomRegistersHub />);
    expect(await screen.findByTestId('custreg-hub-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('custreg-hub-loading-error-retry')).toBeInTheDocument();
  });

  it('Custom registers settings page', async () => {
    boom('/custom-registers');
    await signIn('pm');
    render(<CustomRegisters />);
    expect(await screen.findByTestId('custreg-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('custreg-loading-error-retry')).toBeInTheDocument();
  });
});
