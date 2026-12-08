import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Mail } from './MailPage';

/** M5 (migration 2200): the Mail page reads the module switch and the account, lists the inbox, opens and sends, and works the shared queue. */
describe('Mail', () => {
  it('lists the inbox of the connected mailbox and opens a mail', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/mail" element={<Mail />} /></Routes>, { route: '/mail' });
    expect(await screen.findByTestId('page-mail')).toBeInTheDocument();
    expect(screen.getByTestId('mail-account-line')).toHaveTextContent('demo.user01@example.com');
    const row = await screen.findByTestId('mail-row-7a120000-0000-4000-8000-000000000001');
    await u.click(row);
    expect(await screen.findByTestId('mail-body-7a120000-0000-4000-8000-000000000001')).toHaveTextContent('Site report TR101');
  });

  it('sends a composed mail', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/mail" element={<Mail />} /></Routes>, { route: '/mail' });
    await u.click(await screen.findByTestId('mail-compose'));
    await u.type(screen.getByTestId('mail-compose-to'), 'vendor@example.com');
    await u.type(screen.getByTestId('mail-compose-subject'), 'PO question');
    await u.type(screen.getByTestId('mail-compose-body'), 'When does PO-1001 ship?');
    await u.click(screen.getByTestId('mail-compose-send'));
    await waitFor(() => expect(screen.queryByTestId('mail-compose-form')).not.toBeInTheDocument());
  });

  it('claims a shared-inbox item once', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/mail" element={<Mail />} /></Routes>, { route: '/mail' });
    await u.click(await screen.findByTestId('mail-shared-7a140000-0000-4000-8000-000000000001'));
    const claim = await screen.findByTestId('mail-claim-7a150000-0000-4000-8000-000000000001');
    await u.click(claim);
    await waitFor(() => expect(screen.getByTestId('mail-shared-item-7a150000-0000-4000-8000-000000000001')).toHaveTextContent('claimed'));
  });
});
