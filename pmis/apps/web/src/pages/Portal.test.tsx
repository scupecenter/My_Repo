import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

/** The client read-only portal (spec `docs/spec/client-readonly-portal.md`): a guest lands on the calm portal, staff never see it. */
describe('Client portal', () => {
  it('sends a guest to the portal: scope, end date, shared sites and registers, no write control', async () => {
    await signIn('guest');
    renderApp(<App />, { route: '/' });
    const portal = await screen.findByTestId('portal');
    expect(screen.getByTestId('portal-welcome')).toHaveTextContent('Guest Visitor');
    expect(screen.getByTestId('portal-until')).toHaveTextContent(/2027/);
    expect(screen.getByTestId('portal-readonly')).toBeInTheDocument();
    // the chosen scope of the mock guest (regions 1 and 3, three modules)
    const regions = await screen.findByTestId('portal-regions');
    await waitFor(() => expect(within(regions).getAllByRole('listitem')).toHaveLength(2));
    expect(within(screen.getByTestId('portal-modules')).getAllByRole('listitem')).toHaveLength(3);
    // read model: shared sites and registers
    await waitFor(() => expect(screen.getByTestId('portal-sites').querySelectorAll('li').length).toBeGreaterThan(0));
    // The registers section resolves through QueryStates to the list or to its
    // empty state (the mock guest scope holds no register module, so the empty
    // state is the honest answer here); the heading count must match what shows.
    await waitFor(() => expect(screen.queryByTestId('portal-registers') ?? screen.queryByTestId('portal-registers-states-empty')).toBeTruthy());
    const registersList = screen.queryByTestId('portal-registers');
    if (registersList) expect(registersList.querySelectorAll('li').length).toBeGreaterThan(0);
    else expect(screen.getByRole('heading', { name: /Registers \(0\)/ })).toBeInTheDocument();
    // no write, export, download or message control: the only button is the sign-out
    expect(within(portal).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByTestId('filter-add')).toBeNull();
  });

  it('redirects a guest from a staff route to the portal', async () => {
    await signIn('guest');
    renderApp(<App />, { route: '/sites' });
    expect(await screen.findByTestId('portal')).toBeInTheDocument();
  });

  it('never shows the portal to staff', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/portal' });
    expect(await screen.findByTestId('page-soon')).toBeInTheDocument();
    expect(screen.queryByTestId('portal')).toBeNull();
  });

  it('signs the guest out from the portal', async () => {
    await signIn('guest');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/portal' });
    await u.click(await screen.findByTestId('portal-signout'));
    await waitFor(() => expect(screen.queryByTestId('portal')).toBeNull());
  });
});
