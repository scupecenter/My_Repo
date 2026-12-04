import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterLinkCatalogue } from '@/api/registerLinks';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/** LS-3: the column dialog can make a text column a link to a register in one step (the declaration goes to Settings > Register links). */
beforeEach(() => resetRegisterColumns());

describe('add column as a link to a register', () => {
  it('creates the text column and declares the link, enforce off', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('regcols-add'));
    await u.type(await screen.findByTestId('col-label-en'), 'Order link');
    await u.click(await screen.findByTestId('col-link-on'));
    await u.click(await screen.findByTestId('col-link-to'));
    await u.click(await screen.findByTestId('col-link-to-opt-procurement'));
    await u.type(screen.getByTestId('column-dialog-reason'), 'Link GECOL to the order');
    await u.click(screen.getByTestId('column-dialog-submit'));
    await waitFor(async () => {
      const c = await api.get<RegisterLinkCatalogue>('/settings/register-links');
      const l = c.links.find((x) => x.from_register === 'gecol' && x.field === 'order_link');
      expect(l).toMatchObject({ to_register: 'procurement', enforce: false, enabled: true });
    });
  });
});
