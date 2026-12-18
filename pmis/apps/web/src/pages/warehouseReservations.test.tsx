import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Contract 0.15.1542 (migration 1542): site reservations, off by default. */
describe('Warehouse reservations', () => {
  it('shows no Reservations tab while the setting is off', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await screen.findByTestId('wh-tab-items');
    expect(screen.queryByTestId('wh-tab-reservations')).toBeNull();
  });

  it('the admin switches the setting on with a reason (Settings > Screens > Warehouse)', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/warehouse' });
    const sw = (await screen.findByTestId('whrs-enabled')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('whrs-save'));
    await u.type(await screen.findByTestId('whrs-dialog-reason'), 'pilot');
    await u.click(screen.getByTestId('whrs-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('whrs-save')).toBeDisabled());
    expect((screen.getByTestId('whrs-enabled') as HTMLInputElement).checked).toBe(true);
  });

  it('reserves stock for a site and releases it', async () => {
    await signIn('pm');
    await api.put('/settings/ui-features', { body: { sections: { wh_reservations: { enabled: true, default_days: 14 } }, reason: 'pilot' } as never, version: 0 });
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-reservations'));
    await screen.findByTestId('wh-res-empty');
    await u.click(screen.getByTestId('wh-res-new'));
    const dlg = await screen.findByTestId('wh-res-dialog');
    const site = within(dlg).getByTestId('wh-res-site');
    await waitFor(() => expect(site.querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(site, site.querySelectorAll('option')[1] as HTMLOptionElement);
    const item = within(dlg).getByTestId('wh-res-item');
    await waitFor(() => expect(item.querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(item, item.querySelectorAll('option')[1] as HTMLOptionElement);
    await u.type(within(dlg).getByTestId('wh-res-qty'), '1');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    const rows = await screen.findByTestId('wh-res-list');
    await waitFor(() => expect(rows.querySelectorAll('tr')).toHaveLength(1));
    await u.click(within(rows).getByTestId(/wh-res-release-/));
    const rd = await screen.findByTestId('wh-res-rel-dialog');
    await u.type(within(rd).getByRole('textbox', { name: /reason|السبب/i }), 'Not needed');
    await u.click(within(rd).getByRole('button', { name: /save|confirm|submit|release|حفظ|تأكيد|إفراج/i }));
    await waitFor(() => expect(screen.getByTestId('wh-res-list')).toHaveTextContent(/Released|مُفرَج/));
  });
});
