import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** The product name as a setting (migration 4731, contract 0.15.4731): Settings > Identity, default PMIS; the calendar feeds name their calendar from it. */
describe('product name setting (4731)', () => {
  it('shows PMIS by default and an admin saves a new name with a reason (If-Match)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const puts: { body: unknown; ifMatch: string | null }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/product-name')) puts.push({ body: await request.clone().json(), ifMatch: request.headers.get('If-Match') }); });
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/identity' });
    expect(await screen.findByTestId('page-product-name')).toBeInTheDocument();
    expect(screen.getByTestId('product-name-input')).toHaveValue('PMIS');
    await u.clear(screen.getByTestId('product-name-input'));
    await u.type(screen.getByTestId('product-name-input'), 'North PMIS');
    await u.click(screen.getByTestId('product-name-save'));
    const dlg = await screen.findByTestId('product-name-dialog');
    await u.type(within(dlg).getByRole('textbox'), 'The owner renamed the product');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.body).toMatchObject({ reason: 'The owner renamed the product', product_name: 'North PMIS' });
    expect(puts[0]!.ifMatch).toBe('"0"');
    expect(await screen.findByTestId('product-name-input')).toHaveValue('North PMIS');
  });

  it('refuses a bad name with a field error and a user without the right reads it only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/identity' });
    await screen.findByTestId('page-product-name');
    await u.clear(screen.getByTestId('product-name-input'));
    await u.type(screen.getByTestId('product-name-input'), '!!bad');
    await u.click(screen.getByTestId('product-name-save'));
    const dlg = await screen.findByTestId('product-name-dialog');
    await u.type(within(dlg).getByRole('textbox'), 'Trying a bad name');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    expect(await screen.findByTestId('err-product_name')).toHaveTextContent('Not valid.');
  });

  it('a user without the right reads it only', async () => {
    await signIn('engineer');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/identity' });
    expect(await screen.findByTestId('product-name-read-only')).toBeInTheDocument();
    expect(screen.queryByTestId('product-name-save')).toBeNull();
  });
});
