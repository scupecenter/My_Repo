import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Automation overview (WH-29, 0.15.1514): every automatic switch with state, last run and the link to the owning screen; read only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/automation-overview' });

describe('Settings, automation overview', () => {
  it('lists every automatic switch with its state, last run and owning screen', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-automation-overview')).toBeTruthy();
    expect(await screen.findByTestId('ao-row-tick.daily_digest')).toHaveTextContent('Daily digest');
    expect(screen.getByTestId('ao-state-tick.daily_digest')).toHaveTextContent('On');
    expect(screen.getByTestId('ao-row-export.unattended')).toHaveTextContent('1 of 2 schedules on');
    expect(screen.getByTestId('ao-state-export.unattended')).toHaveTextContent('Off');
    expect(screen.getByTestId('ao-row-dashboard.snapshot')).toHaveTextContent('weekly, weekday 4');
    expect(screen.getByTestId('ao-link-export.unattended')).toHaveAttribute('href', '/admin/settings/data/export');
    expect(screen.getByTestId('ao-link-tick.daily_digest')).toHaveAttribute('href', '/admin/logs/job-runs');
  });
});
