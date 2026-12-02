import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyJobs } from './MyJobs';

/** U-06 on the mock layer: own jobs by default, everyone's and the log runs only for a viewer with the log-read right, the kind filter narrows. */
const page = () => renderApp(<Routes><Route path="/my-jobs" element={<MyJobs />} /></Routes>, { route: '/my-jobs' });

describe('Jobs (U-06)', () => {
  it('lists own jobs with one status set and hides the log runs until "everyone and the logs" is on (admin)', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('job-master_export');
    expect(screen.getByTestId('job-zip_export')).toBeInTheDocument();
    expect(screen.queryByTestId('job-job_run')).toBeNull();
    await userEvent.click(screen.getByTestId('jobs-all'));
    await screen.findByTestId('job-job_run');
  });

  it('a viewer without the right asking for all still sees own jobs only', async () => {
    await signIn('engineer');
    page();
    await screen.findByTestId('job-master_export');
    await userEvent.click(screen.getByTestId('jobs-all'));
    await waitFor(() => expect(screen.getByTestId('jobs-all')).toBeChecked());
    expect(screen.queryByTestId('job-job_run')).toBeNull();
  });

  it('the kind filter narrows the list', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('job-master_export');
    await userEvent.selectOptions(screen.getByTestId('jobs-kind'), 'zip_export');
    await waitFor(() => expect(screen.queryByTestId('job-master_export')).toBeNull());
    expect(screen.getByTestId('job-zip_export')).toBeInTheDocument();
  });
});
