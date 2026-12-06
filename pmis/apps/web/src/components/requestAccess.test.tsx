import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NoPermission } from '@/components/States';
import { AccessRequestsPanel } from '@/components/AccessRequestsPanel';
import { renderApp, signIn } from '@/test/utils';

/** N-045 option B: the locked-area state writes a request; the admin panel lists it and opens the decision dialog. Nothing is granted by the request. */
describe('Access requests', () => {
  it('NoPermission sends the request once and confirms it', async () => {
    const u = userEvent.setup();
    renderApp(<NoPermission />);
    await u.click(screen.getByTestId('state-no-permission-request'));
    expect(await screen.findByTestId('state-no-permission-sent')).toBeInTheDocument();
    expect(screen.queryByTestId('state-no-permission-request')).toBeNull();
  });
  it('the admin panel lists the open request and opens the approve dialog with profile and module', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<AccessRequestsPanel />);
    const panel = await screen.findByTestId('access-requests');
    expect(panel).toHaveTextContent('/reports/finance');
    await u.click(await screen.findByTestId(/^access-approve-/));
    expect(await screen.findByTestId('access-profile')).toBeInTheDocument();
    expect(screen.getByTestId('access-module')).toHaveValue('reports');
  });
});
