import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    // the late / do_now / waiting buckets are untouched
    expect(screen.getByTestId('my-work-bucket-late')).toBeInTheDocument();
    expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent('7');
  });
});

/** A15: on a phone width My Work swaps the table for task cards. */
describe('My Work: phone cards (A15)', () => {
  const wide = window.matchMedia;
  afterEach(() => { window.matchMedia = wide; vi.restoreAllMocks(); });
  it('a narrow screen renders a card per task instead of the grid rows', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    const cards = await screen.findByTestId('my-work-cards-do_now');
    expect(within(cards).getAllByTestId(/^task-card-open-/).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('my-work-head')).toBeNull();
    // the wide layout keeps its header and has no card list
  });
  it('the wide layout keeps the table and shows no card list', async () => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    expect(await screen.findByTestId('my-work-head')).toBeInTheDocument();
    expect(screen.queryByTestId('my-work-cards-do_now')).toBeNull();
  });
});
