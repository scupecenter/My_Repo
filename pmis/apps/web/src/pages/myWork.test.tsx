import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

/** N-097 (0.15.836): My Work gains the claim pool bucket: unclaimed tasks of a type flagged claim_pool that the caller may claim. */
describe('My Work: the claim pool bucket (N-097)', () => {
  it('the pool section lists only the flagged, claimable tasks', async () => {
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    const pool = await screen.findByTestId('my-work-bucket-pool');
    await waitFor(() => expect(within(pool).getByTestId('my-work-count-pool')).toHaveTextContent('1'));
    expect(within(pool).getAllByText(/CW access permission/).length).toBeGreaterThan(0);
    // unflagged tasks stay out of the pool
    expect(within(pool).queryByText(/TE PAC/)).toBeNull();
    // the late / waiting buckets are untouched; do_now drops the one task of the cancelled site (SC-2, 0.15.4070)
    expect(screen.getByTestId('my-work-bucket-late')).toBeInTheDocument();
    expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent('6');
  });
});
