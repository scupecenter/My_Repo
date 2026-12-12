import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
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
    const regions = screen.getByTestId('portal-regions');
    await waitFor(() => expect(within(regions).getAllByRole('listitem')).toHaveLength(2));
    expect(within(screen.getByTestId('portal-modules')).getAllByRole('listitem')).toHaveLength(3);
    // read model: shared sites and registers
    await waitFor(() => expect(screen.getByTestId('portal-sites').querySelectorAll('li').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByTestId('portal-registers').querySelectorAll('li').length).toBeGreaterThan(0));
    // no write, export, download or message control: the only button is the sign-out
    expect(within(portal).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByTestId('filter-add')).toBeNull();
  });

  it('shows no alerts strip by default, and the expiry chips only after the Settings option is turned on', async () => {
    await signIn('guest');
    renderApp(<App />, { route: '/' });
    await screen.findByTestId('portal');
    await waitFor(() => expect(screen.getByTestId('portal-sites').querySelectorAll('li').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('portal-alerts')).toBeNull();
  });

  it('draws only expiry chips when the option is on, with no failed jobs or link health', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/guest-access/alerts-strip');
    await api.put('/settings/guest-access/alerts-strip', { version: cur.version, body: { enabled: true, reason: 'Client reviews permits' } });
    await signIn('guest');
    renderApp(<App />, { route: '/' });
    const strip = await screen.findByTestId('portal-alerts');
    expect(within(strip).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByTestId('portal-alert-permits_hse')).toHaveTextContent(/1 expired, 3 due within 30 days/);
    expect(screen.queryByText(/failed job|link health/i)).toBeNull();
    // back to the default for the other tests of this file
    await signIn('pm');
    const now = await api.get<{ version: number }>('/settings/guest-access/alerts-strip');
    await api.put('/settings/guest-access/alerts-strip', { version: now.version, body: { enabled: false, reason: 'Back to default' } });
  }, 30_000);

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
