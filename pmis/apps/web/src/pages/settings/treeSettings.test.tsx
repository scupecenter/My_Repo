import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** L-Tree batch 1c (migration 1371): Settings > Screens > Interface, the per-screen switch of the Library side tree. */
const settings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });

describe('Settings > Screens > Interface, the side tree switch', () => {
  it('shows the four screens on by default and an admin saves a change with a reason and If-Match', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const puts: { body: unknown; ifMatch: string | null }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json(), ifMatch: request.headers.get('If-Match') }); });
    settings();
    expect(await screen.findByTestId('page-utree')).toBeInTheDocument();
    for (const k of ['archive', 'media', 'forms', 'site_documents']) expect(screen.getByTestId(`utree-${k}`)).toBeChecked();
    await u.click(screen.getByTestId('utree-media'));
    await u.click(screen.getByTestId('utree-save'));
    const dlg = await screen.findByTestId('utree-dialog');
    await u.type(within(dlg).getByRole('textbox'), 'No tree on Media');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.body).toMatchObject({ reason: 'No tree on Media', sections: { tree: { archive: true, media: false, forms: true, site_documents: true } } });
    expect(puts[0]!.ifMatch).toBe('"0"');
  });

  it('a user without the right reads it only', async () => {
    await signIn('engineer');
    settings();
    expect(await screen.findByTestId('utree-read-only')).toBeInTheDocument();
    expect(screen.getByTestId('utree-archive')).toBeDisabled();
  });
});
