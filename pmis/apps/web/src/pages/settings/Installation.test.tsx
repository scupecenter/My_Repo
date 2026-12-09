import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { fmtUptime } from './Installation';
import { SettingsRoutes } from './Settings';

/** SET-PROP-6 (contract 0.15.2794): the read only Installation card of Settings > Data. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/installation' });

describe('Installation (Settings > Data)', () => {
  it('shows what the installation is made of, and edits nothing', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('inst-app-version')).toHaveTextContent('0.1.0');
    expect(screen.getByTestId('inst-app-build')).toHaveTextContent('a1b2c3d4');
    expect(screen.getByTestId('inst-node')).toHaveTextContent('v22.0.0');
    expect(screen.getByTestId('inst-env')).toHaveTextContent('production');
    expect(screen.getByTestId('inst-db-version')).toHaveTextContent('16.4');
    expect(screen.getByTestId('inst-db-tz')).toHaveTextContent('Africa/Tripoli');
    expect(screen.getByTestId('inst-mig-count')).toHaveTextContent('2794');
    expect(screen.getByTestId('inst-mig-last')).toHaveTextContent('2794_installation_info');
    expect(screen.getByTestId('inst-uptime')).toHaveTextContent(/\d/);
    expect(screen.getByTestId('inst-started')).not.toHaveTextContent(/^$/);
  }, T);

  it('a non-admin gets the refusal, not the numbers', async () => {
    await signIn('engineer');
    open();
    expect(await screen.findByTestId('inst-error')).toBeInTheDocument();
    expect(screen.queryByTestId('inst-app-version')).not.toBeInTheDocument();
  }, T);

  it('fmtUptime writes days, hours and minutes', () => {
    const t = (k: string, o?: Record<string, unknown>) => `${o?.n}${k.slice(-1)}`;
    expect(fmtUptime(273720, t)).toBe('3d 4h 2m');
    expect(fmtUptime(3600, t)).toBe('1h 0m');
    expect(fmtUptime(65, t)).toBe('1m');
    expect(fmtUptime(0, t)).toBe('0m');
  });
});
