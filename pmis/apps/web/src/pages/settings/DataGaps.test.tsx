import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Data gaps (202701021245): findings table, lifecycle action with a reason, scan queueing. */
const page = () => renderApp(
  <Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
  { route: '/admin/settings/data/data-gaps' },
);

describe('Settings, data gaps', () => {
  it('lists findings with deep link, severity and status', async () => {
    await signIn('pm');
    page();
    const table = await screen.findByTestId('dg-table');
    expect(table).toHaveTextContent('Site data to complete');
    expect(table).toHaveTextContent('latitude');
    expect(screen.getByTestId('dg-summary')).toHaveTextContent('1');
  });

  it('acknowledges a finding with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('dg-table');
    await u.type(screen.getByTestId('dg-reason'), 'working on it');
    const buttons = screen.getAllByTestId(/^dg-act-acknowledge-/);
    await u.click(buttons[0]!);
    expect(await screen.findByTestId('toast')).toHaveTextContent(/Done|تم/);
  });

  it('queues a scan', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('dg-table');
    await u.click(screen.getByTestId('dg-scan'));
    expect(await screen.findByTestId('toast')).toHaveTextContent(/Scan queued|أُدرج الفحص/);
  });
});
