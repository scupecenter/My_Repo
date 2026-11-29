import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { IntakeReview } from '@/pages/IntakeReview';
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

  it('adds typed names to the queue', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeReview />);
    await screen.findByTestId('intake-table');
    await u.type(screen.getByTestId('intake-names'), 'Brand New Site');
    await u.click(screen.getByTestId('intake-stage'));
    await waitFor(() => expect(screen.getByTestId('intake-table')).toHaveTextContent('Brand New Site'));
  });

  it('lists look-alike records without any merge action', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeReview />);
    await u.click(await screen.findByTestId('dup-show'));
    expect(await screen.findByTestId('dup-table')).toHaveTextContent('TR-0009');
    expect(screen.queryByText(/merge now/i)).toBeNull();
  });
});
