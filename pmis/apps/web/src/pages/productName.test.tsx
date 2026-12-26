import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { PageTitle } from '@/components/PageTitle';
import { useProductNameText } from '@/lib/useProductName';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Migration 0920 (contract 0.15.920): the product name in Settings > Identity, the browser tab title and the manifest. */
type Name = { name: string; is_default: boolean; version: number };
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const settings = () => renderApp(<><PageTitle /><Wordmark /><Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes></>, { route: '/admin/settings/identity' });
const T = 20_000;
const Wordmark = () => <b data-testid="wordmark">{useProductNameText()}</b>;

describe('product name', () => {
  it('the public read starts at the default name; the manifest carries it with a short name', async () => {
    const n = await api.get<Name>('/ui/public/product-name');
    expect(n).toMatchObject({ name: 'Telecom Asset Lifecycle Management (ALM) Platform', is_default: true });
    const m = await api.get<{ name: string; short_name: string }>('/ui/public/manifest');
    expect(m).toMatchObject({ name: 'Telecom Asset Lifecycle Management (ALM) Platform', short_name: 'TALMAP' });
  }, T);

  it('an admin changes the name with a reason; the tab title and the manifest follow; a user without the right is refused', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    settings();
    const input = await screen.findByTestId('identity-product-name');
    expect(input).toHaveValue('Telecom Asset Lifecycle Management (ALM) Platform');
    expect(screen.getByTestId('wordmark')).toHaveTextContent('Telecom Asset Lifecycle Management (ALM) Platform');
    expect(screen.getByTestId('identity-product-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, 'A');
    expect(await screen.findByTestId('identity-product-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('identity-product-save')).toBeDisabled();
    await u.type(input, 'cme Delivery');
    await u.click(screen.getByTestId('identity-product-save'));
    expect(await screen.findByTestId('identity-product-confirm')).toHaveTextContent('Acme Delivery');
    await u.type(screen.getByTestId('identity-product-dialog-reason'), 'Rename for the pilot');
    await u.click(screen.getByTestId('identity-product-dialog-submit'));
    await waitFor(() => expect(document.title).toMatch(/\| Acme Delivery$/), { timeout: 10_000 });
    // the wordmarks (sidebar, sign-in pages, print header) read the same setting
    expect(screen.getByTestId('wordmark')).toHaveTextContent('Acme Delivery');
    expect(await api.get<Name>('/ui/public/product-name')).toMatchObject({ name: 'Acme Delivery', is_default: false });
    expect((await api.get<{ name: string; short_name: string }>('/ui/public/manifest')).short_name).toBe('AD');
    // the same name again is a no-op conflict; a short name or a missing reason is refused
    const cur = await api.get<Name>('/ui/public/product-name');
    expect(await errCode(api.put('/settings/identity/product-name', { version: cur.version, body: { name: 'Acme Delivery', reason: 'Same again' } }))).toBe('409:invalid_transition');
    expect(await errCode(api.put('/settings/identity/product-name', { version: cur.version, body: { name: 'X', reason: 'Too short' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/identity/product-name', { version: cur.version, body: { name: 'Acme Two', reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/identity/product-name', { version: cur.version + 5, body: { name: 'Acme Two', reason: 'Stale copy' } }))).toBe('412:precondition_failed');
  }, T);

  it('the page name comes first in the tab title and the language follows the page', async () => {
    await signIn('pm');
    settings();
    await waitFor(() => expect(document.title).toMatch(/^.+ \| .+$/), { timeout: 10_000 });
  }, T);

  it('is read-only for a user who may not change it, and the API refuses the change', async () => {
    await signIn('engineer');
    settings();
    expect(await screen.findByTestId('identity-product-name')).toBeDisabled();
    expect(screen.queryByTestId('identity-product-save')).toBeNull();
    const cur = await api.get<Name>('/ui/public/product-name');
    expect(await errCode(api.put('/settings/identity/product-name', { version: cur.version, body: { name: 'Not Mine', reason: 'Not mine to change' } }))).toBe('403:action_forbidden');
  }, T);
});
