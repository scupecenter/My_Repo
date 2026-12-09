import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Who is working b3 (migration 4835): Settings > Screens > Interface, the per-surface switch of the co-editing presence. */
const settings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });

describe('Settings > Screens > Interface, the Who is working switch', () => {
  it('shows both surfaces on by default and an admin saves a change with a reason and If-Match', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const puts: { body: unknown; ifMatch: string | null }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PUT' && request.url.endsWith('/settings/ui-features')) puts.push({ body: await request.clone().json(), ifMatch: request.headers.get('If-Match') }); });
    settings();
    expect(await screen.findByTestId('page-upresence')).toBeInTheDocument();
    for (const k of ['registers', 'record']) expect(screen.getByTestId(`upresence-${k}`)).toBeChecked();
    await u.click(screen.getByTestId('upresence-record'));
    await u.click(screen.getByTestId('upresence-save'));
    const dlg = await screen.findByTestId('upresence-dialog');
    await u.type(within(dlg).getByRole('textbox'), 'No Away marks for now');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.body).toMatchObject({ reason: 'No Away marks for now', sections: { presence: { registers: true, record: false } } });
    expect(puts[0]!.ifMatch).toBe('"0"');
  });

  it('a user without the right reads it only', async () => {
    await signIn('engineer');
    settings();
    expect(await screen.findByTestId('upresence-read-only')).toBeInTheDocument();
    expect(screen.getByTestId('upresence-registers')).toBeDisabled();
  });
});
