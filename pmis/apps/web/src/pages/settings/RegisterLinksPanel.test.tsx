import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './RegisterLinksPanel';

const page = () => renderApp(<Routes><Route path="/x" element={<RegisterLinksPanel />} /></Routes>, { route: '/x' });
beforeEach(() => resetRegisterLinks());

describe('register link catalogue (0713)', () => {
  it('switches a link off with a reason, and nothing is removed', async () => {
    await signIn('pm');
    page();
    const sw = await screen.findByTestId('link-enabled-warehouse-procurement_order_id');
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    const dlg = await screen.findByTestId('link-flag-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'pause this link');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.getByTestId('link-enabled-warehouse-procurement_order_id')).not.toBeChecked());
    expect(screen.getByTestId('link-row-issues-risk_entity_id')).toBeInTheDocument();
  });

  it('is read only for a user who is not an admin', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('link-enabled-warehouse-procurement_order_id')).toBeDisabled();
    expect(screen.queryByTestId('links-add')).toBeNull();
  });

  it('shows the shared error with a retry when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
    page();
    expect(await screen.findByTestId('links-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('links-loading-error-retry')).toBeInTheDocument();
  });
});
