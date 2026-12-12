import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Backup (audit P14, gap 12): read only, System Admin only. The mock has a recent successful base backup, the Drive copy off by default and never run. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/backup' });

describe('Settings > Data > Backup', () => {
  it('shows the base schedule and retention, the last successful backup and the Drive copy off, and offers no write action', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-backup-settings')).toBeInTheDocument();
    expect(screen.getByTestId('backup-schedule-sham-db-basebackup')).toHaveTextContent('Daily 02:00');
    expect(screen.getByTestId('backup-schedule-sham-db-check')).toHaveTextContent('Every 15 minutes');
    expect(screen.getByTestId('backup-retention')).toHaveTextContent('14');
    expect(screen.getByTestId('backup-last')).toHaveTextContent('full');
    expect(screen.getByTestId('backup-drive-enabled')).toHaveTextContent(/Off|متوقف/);
    expect(screen.getByTestId('backup-prov-status')).toHaveTextContent(/Not provisioned|غير مجهَّز/);
    expect(screen.getByTestId('backup-link-values')).toHaveAttribute('href', '/admin/settings/data/values');
    expect(screen.getByTestId('backup-link-jobs')).toHaveAttribute('href', '/admin/logs/job-runs');
    expect(screen.getByTestId('backup-link-syslog')).toHaveAttribute('href', '/admin/logs/system');
    expect(screen.getByTestId('backup-link-reset')).toHaveAttribute('href', '/admin/settings/data/reset');
    expect(screen.getByTestId('backup-link-alerts')).toHaveAttribute('href', '/admin/settings/security/alerts');
    expect(screen.getByTestId('backup-refresh')).toHaveAccessibleName();
    expect(screen.queryByTestId('sv-backup-save')).not.toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-backup')).toBeInTheDocument();
  });
});
