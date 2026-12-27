import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Backup: every copy is prepared, activated and scheduled here. The mock has a recent successful base backup and the Drive copy off by default. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/backup' });

describe('Settings > Data > Backup', () => {
  it('shows the base schedule and retention, the last successful backup and the Drive copy off, and offers the storage, backup and restore activation actions', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-backup-settings')).toBeInTheDocument();
    expect(screen.getByTestId('backup-schedule-db-basebackup')).toHaveTextContent('Daily 02:00');
    expect(screen.getByTestId('backup-schedule-db-check')).toHaveTextContent('Every 15 minutes');
    expect(screen.getByTestId('backup-retention')).toHaveTextContent('14');
    expect(screen.getByTestId('backup-last')).toHaveTextContent('full');
    expect(screen.getByTestId('backup-drive-enabled')).toHaveTextContent(/Off|متوقف/);
    expect(screen.getByTestId('backup-prov-status')).toHaveTextContent(/Not provisioned|غير مجهَّز/);
    // No system-values door: Drive is a destination of this screen only.
    expect(screen.queryByTestId('backup-link-values')).not.toBeInTheDocument();
    expect(screen.getByTestId('backup-link-jobs')).toHaveAttribute('href', '/admin/logs/job-runs');
    expect(screen.getByTestId('backup-link-syslog')).toHaveAttribute('href', '/admin/logs/system');
    expect(screen.getByTestId('backup-link-reset')).toHaveAttribute('href', '/admin/settings/data/reset');
    expect(screen.getByTestId('backup-link-alerts')).toHaveAttribute('href', '/admin/settings/security/alerts');
    expect(screen.getByTestId('backup-refresh')).toHaveAccessibleName();
    expect(await screen.findByTestId('storage-settings')).toBeInTheDocument();
    expect(await screen.findByTestId('backup-activation')).toBeInTheDocument();
    expect(screen.getByTestId('backup-restore')).toBeInTheDocument();
    expect(screen.getByTestId('storage-wipe')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-run')).toBeInTheDocument();
    // Point-in-time and stored-files copies live on the same screen.
    expect(screen.getByTestId('backup-pitr')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-pitr_enabled')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-pitr_repo1')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-pitr_weekly_repo')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-pitr_monthly_repo')).toBeInTheDocument();
    for (const n of [1, 2, 3, 4]) expect(screen.getByTestId(`backup-act-pitr_sftp_fingerprint_${n}`)).toBeInTheDocument();
    expect(screen.getByTestId('backup-files')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-files_enabled')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-files_repository')).toBeInTheDocument();
    expect(screen.getByTestId('backup-act-files_password')).toBeInTheDocument();
    expect(screen.getByTestId('backup-schedule-files-backup')).toHaveTextContent('Daily 02:00');
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-backup')).toBeInTheDocument();
  });
});

