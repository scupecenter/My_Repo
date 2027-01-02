import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { seedPending } from '@/mocks/handlers.attendance';
import { renderApp, signIn } from '@/test/utils';

describe('M9 Attendance off-site approvals', () => {
  it('shows an empty queue with a zero count', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    expect(await screen.findByTestId('atts-approvals-empty')).toBeTruthy();
    expect(screen.getByTestId('atts-pending-count').textContent).toMatch(/0 waiting/);
    expect(screen.queryByTestId('atts-bulk-approve')).toBeNull();
  });

  it('decides the ticked punches with one reason; they move to the decided tab', async () => {
    seedPending(3);
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    expect((await screen.findAllByTestId('atts-approval-row')).length).toBe(3);
    expect(screen.getByTestId('atts-pending-count').textContent).toMatch(/3 waiting/);
    expect((screen.getByTestId('atts-bulk-approve') as HTMLButtonElement).disabled).toBe(true);
    await u.click(screen.getByTestId('atts-sel-all'));
    expect((screen.getByTestId('atts-bulk-approve') as HTMLButtonElement).textContent).toMatch(/Approve 3/);
    await u.click(screen.getByTestId('atts-bulk-reject'));
    const dlg = await screen.findByTestId('atts-bulk-dialog');
    expect(dlg.textContent).toMatch(/Reject 3/);
    await u.type(await screen.findByTestId('atts-bulk-dialog-reason'), 'not at site');
    await u.click(screen.getByTestId('atts-bulk-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('atts-bulk-dialog')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('atts-approvals-empty')).toBeTruthy());
    await u.click(screen.getByTestId('atts-tab-decided'));
    await waitFor(() => expect(screen.getAllByTestId('atts-approval-row').length).toBe(3));
    expect(within(screen.getAllByTestId('atts-approval-row')[0]!).getByText(/Rejected/i)).toBeTruthy();
  });

  it('does not let more than one decision stand without a reason', async () => {
    seedPending(1);
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('atts-sel-all'));
    await u.click(screen.getByTestId('atts-bulk-approve'));
    await u.click(await screen.findByTestId('atts-bulk-dialog-submit'));
    expect(screen.getByTestId('atts-bulk-dialog')).toBeTruthy();
    expect(screen.getAllByTestId('atts-approval-row').length).toBe(1);
  });
});
