import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InvitationsTab } from '@/components/InvitationsTab';

/** FR-12 slice 2 batch 14: invitations, stage-times ranking, import sites and time-in-state on the shared table. */
describe('Shared table, batch 14', () => {
  it('shows the invitations on the shared table with the screen search and filter', async () => {
    await signIn('pm');
    renderApp(<InvitationsTab />);
    expect(await screen.findByTestId('invitations-empty')).toBeInTheDocument();
    expect(screen.getByTestId('invitations-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('invitations-search')).toBeInTheDocument();
    expect(screen.getByTestId('invitations-filter-status')).toBeInTheDocument();
  });
});
