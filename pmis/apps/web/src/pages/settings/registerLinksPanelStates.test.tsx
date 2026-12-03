import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './RegisterLinksPanel';

/** Empty, failed and refused states of Settings > Register links (4102 stack). Complements RegisterLinksPanel.test.tsx. */
const page = () => renderApp(<Routes><Route path="/x" element={<RegisterLinksPanel />} /></Routes>, { route: '/x' });
beforeEach(() => resetRegisterLinks());

describe('register links panel states', () => {
  it('shows the empty state when no link is declared', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ links: [], version: 1, can_edit: true }, { headers: { ETag: '"1"' } })));
    page();
    expect(await screen.findByTestId('links-empty')).toBeInTheDocument();
  });

  it('shows nothing, and no crash, when the list cannot be read', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ type: 'about:blank', title: 'Server error', status: 500, code: 'internal' }, { status: 500 })));
    page();
    await waitFor(() => expect(screen.queryByTestId('link-row-warehouse-procurement_order_id')).toBeNull());
    expect(screen.queryByTestId('links-empty')).toBeNull();
    expect(screen.queryByTestId('links-add')).toBeNull();
  });

  it('a reader sees the links but no add or edit controls', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('link-row-warehouse-procurement_order_id')).toBeInTheDocument();
    expect(screen.queryByTestId('links-add')).toBeNull();
    expect(screen.queryByTestId('link-edit-warehouse-procurement_order_id')).toBeNull();
  });

  it('a refused save shows the error in the dialog and the link keeps its state', async () => {
    await signIn('pm');
    server.use(http.put(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ type: 'about:blank', title: 'Validation failed', status: 422, code: 'validation_failed', errors: [{ path: '/links/0/label_fields', code: 'invalid' }] }, { status: 422 })));
    page();
    const sw = await screen.findByTestId('link-enabled-warehouse-procurement_order_id');
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    const dlg = await screen.findByTestId('link-flag-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'pause this link');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    expect(await screen.findByTestId('link-flag-dialog-error')).toBeInTheDocument();
    expect(screen.getByTestId('link-enabled-warehouse-procurement_order_id')).toBeChecked();
  });
});
