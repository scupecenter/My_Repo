import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ActivityReport } from './ActivityReport';
import { JobRuns, Deployments } from './JobRuns';
import { MailDelivery } from './MailDelivery';

/** FR-12 slice 2 batch 4: the remaining log screens on the shared table (rows are role=row inside the -body group). */
describe('Log screens on the shared table', () => {
  it('lists job runs as table rows', async () => {
    await signIn('pm');
    renderApp(<JobRuns />);
    const row = await screen.findByTestId('job-job-1');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('jobs-body')).toContainElement(row);
  });

  it('lists deployments as table rows', async () => {
    await signIn('pm');
    renderApp(<Deployments />);
    const row = await screen.findByTestId('deployment-dep-8');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('deployments-body')).toContainElement(row);
  });

  it('lists the mail outbox as table rows', async () => {
    await signIn('pm');
    renderApp(<MailDelivery />);
    const row = await screen.findByTestId('mail-row-9c000000-0000-4000-8000-000000000001');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('mail-body')).toContainElement(row);
  });

  it('lists the activity report users as table rows', async () => {
    await signIn('pm');
    renderApp(<ActivityReport />);
    const row = await screen.findByTestId('report-user-1001');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('report-body')).toContainElement(row);
  });
});
