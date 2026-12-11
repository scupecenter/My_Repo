import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StaffDirectory } from './StaffDirectory';

/** REP2-F2 (0.15.9154): the employee directory page. */
describe('staff directory', () => {
  it('lists active staff, searches by name, and shows inactive rows with their hidden phone', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<StaffDirectory />, { route: '/staff-directory' });
    expect(await screen.findByTestId('staff-dir-row-1001')).toBeInTheDocument();
    expect(screen.getByTestId('staff-dir-row-1203')).toBeInTheDocument();
    expect(screen.queryByTestId('staff-dir-row-1104')).toBeNull(); // inactive is out by default
    await u.type(screen.getByTestId('staff-dir-search'), 'Demo User 02');
    await waitFor(() => expect(screen.getByTestId('staff-dir-row-1102')).toBeInTheDocument());
    expect(screen.queryByTestId('staff-dir-row-1001')).toBeNull();
    await u.clear(screen.getByTestId('staff-dir-search'));
    await u.selectOptions(screen.getByTestId('staff-dir-status'), 'all');
    await waitFor(() => expect(screen.getByTestId('staff-dir-row-1104')).toBeInTheDocument());
    expect(screen.getByTestId('staff-dir-row-1104')).toHaveTextContent('Hidden');
  });

  it('filters by team', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<StaffDirectory />, { route: '/staff-directory' });
    expect(await screen.findByTestId('staff-dir-row-1001')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('staff-dir-team'), 'cw');
    await waitFor(() => expect(screen.getByTestId('staff-dir-row-1203')).toBeInTheDocument());
    expect(screen.queryByTestId('staff-dir-row-1001')).toBeNull();
  });
});
