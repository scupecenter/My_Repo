import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CountersPanel } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

// N-129 (0.15.3180, migration 3180): the earned value cost indicators CPI and CV.

describe('EVM switch in Settings > Dashboard (N-129, off by default)', () => {
  it('is registered, off by default, and the toggle arms the save', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    const on = await screen.findByTestId('dsettings-evm-enabled');
    expect(on).not.toBeChecked();
    expect(screen.getByTestId('dsettings-evm-save')).toBeDisabled();
    fireEvent.click(on);
    expect(screen.getByTestId('dsettings-evm-save')).toBeEnabled();
  }, 30_000);
});

describe('counters card: the new KPI units (ratio, money)', () => {
  const ex = {
    counters: {
    available: true,
    kpis: [
      { code: 'cost_perf_index', unit: 'ratio', direction: 'higher', value: 1.234, green: 1, amber: 0.9, colour: 'green' },
      { code: 'cost_variance', unit: 'money', direction: 'higher', value: 12500.5, green: 0, amber: -10000, colour: 'green' },
      { code: 'cost_variance_neg', unit: 'money', direction: 'higher', value: -4000, green: 0, amber: -10000, colour: 'amber' },
      { code: 'sla_breach', unit: 'pct', direction: 'lower', value: 12.5, green: 5, amber: 10, colour: 'red' },
    ],
    pending_kpis: [],
    sla_totals: { open_tasks: 10, breach: 1, at_risk: 2 },
    sla_by_stage: [],
    sites_total: 10,
    site_master_menus: [],
    },
  } as never;
  it('shows the index with two decimals and the variance grouped, and keeps the other units', () => {
    renderApp(<CountersPanel ex={ex} />);
    expect(screen.getByTestId('dash-counter-cost_perf_index')).toHaveTextContent('1.23');
    expect(screen.getByTestId('dash-counter-cost_variance')).toHaveTextContent('12,500.5');
    expect(screen.getByTestId('dash-counter-cost_variance_neg')).toHaveTextContent('-4,000');
    expect(screen.getByTestId('dash-counter-sla_breach')).toHaveTextContent('12.5%');
  });
});
