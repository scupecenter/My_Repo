import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { WhoCanAct } from './WhoCanAct';

/** Who can act on this (FR-7 phases 2 and 3, 0.15.9520): a closed, read-only panel for System Admins; the server is asked only when it is opened. */
describe('WhoCanAct', () => {
  it('shows nothing to anybody who is not a System Admin', async () => {
    await signIn('engineer');
    renderApp(<WhoCanAct kind="task" refId="00000000-0000-4000-8000-0000000000b1" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('who-can-act-toggle')).not.toBeInTheDocument();
  });

  it('opens to the rule and the people of both levels, and says who may not approve a snag', async () => {
    await signIn('pm');
    renderApp(<WhoCanAct kind="snag" refId="00000000-0000-4000-8000-0000000000b2" />);
    const toggle = await screen.findByTestId('who-can-act-toggle');
    expect(screen.queryByTestId('who-can-act-body')).not.toBeInTheDocument();
    await userEvent.click(toggle);
    await waitFor(() => expect(screen.getByTestId('who-can-act-rule-L1')).toHaveTextContent('Any one'));
    expect(screen.getByTestId('who-can-act-rule-L2')).toHaveTextContent('All members');
    expect(screen.getByTestId('who-can-act-people-L1')).toHaveTextContent('Demo Approver');
    expect(screen.getByTestId('who-can-act-excluded')).toHaveTextContent('1');
    expect(screen.getByTestId('who-can-act-body').querySelectorAll('input, select, textarea')).toHaveLength(0);
  });
});
