import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { IntakeReview } from '@/pages/IntakeReview';
import { getDraft } from '@/api/views';
import { renderApp, signIn } from '@/test/utils';

describe('data intake review queue (mock API)', () => {
  it('shows a pre-selected match, accepts it with one click only after a reason, and never accepts by itself', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeReview />);
    const table = await screen.findByTestId('intake-table');
    expect(table).toHaveTextContent('Tripoli Central');
    const rows = await screen.findAllByTestId(/^intake-row-/);
    expect(rows.map((r) => r.getAttribute('data-preselected'))).toEqual(['true', 'false']);
    const accept = screen.getByTestId('intake-accept-pre');
    expect(accept).toBeDisabled();
    await u.type(screen.getByTestId('intake-reason'), 'checked the names');
    expect(accept).toBeEnabled();
    await u.click(accept);
    await waitFor(() => expect(screen.getAllByTestId(/^intake-row-/)).toHaveLength(1));
    expect(screen.getByTestId('intake-status-accepted')).toHaveTextContent('(1)');
    expect(screen.getByTestId('intake-status-pending')).toHaveTextContent('(1)');
  });

  it('R3-6: typed names are kept as a server draft (guard area pages) and offered back after a reload', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const a = renderApp(<IntakeReview />);
    await screen.findByTestId('intake-table');
    await u.type(screen.getByTestId('intake-names'), 'Draft Site Name');
    await waitFor(async () => expect((await getDraft('form.intake-review'))?.payload).toMatchObject({ 'intake-names': 'Draft Site Name' }), { timeout: 4000 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('Draft Site Name');
    a.unmount();
    renderApp(<IntakeReview />);
    expect(await screen.findByTestId('draft-intake-review-found')).toHaveTextContent('unsaved draft from');
    await u.click(await screen.findByTestId('draft-intake-review-restore'));
    expect(screen.getByTestId('intake-names')).toHaveValue('Draft Site Name');
  });

  it('adds typed names to the queue', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeReview />);
    await screen.findByTestId('intake-table');
    await u.type(screen.getByTestId('intake-names'), 'Brand New Site');
    await u.click(screen.getByTestId('intake-stage'));
    await waitFor(() => expect(screen.getByTestId('intake-table')).toHaveTextContent('Brand New Site'));
  });
}
  it('DI-7: a file shows its plan first (score and kind, or why a table is skipped) and storing puts its names in the queue', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeReview />);
    await screen.findByTestId('intake-table');
    const file = new File(['x'], 'plan.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await u.upload(screen.getByTestId('inbox-file'), file);
    await u.click(screen.getByTestId('inbox-preview'));
    const plan = await screen.findByTestId('inbox-plan');
    expect(plan).toHaveTextContent('New Inbox Site');
    expect(plan).toHaveTextContent('New Demand');
    const rows = await screen.findAllByTestId(/^inbox-plan-row-/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('New Inbox Site');
    expect(rows[1]).toHaveTextContent('New Demand');
    await u.click(screen.getByTestId('inbox-store'));
    await waitFor(() => expect(screen.getByTestId('intake-table')).toHaveTextContent('New Inbox Site'));
  });
});
