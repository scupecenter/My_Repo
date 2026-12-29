import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/** G2: a rename or create screen warns (never blocks) when the Arabic name is missing. */
beforeEach(() => resetRegisterColumns());

describe('missing Arabic name warning', () => {
  it('shows under the column dialog until the Arabic name is typed', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('regcols-add'));
    expect(screen.queryByTestId('col-ar-missing')).not.toBeInTheDocument();           // nothing typed yet
    await u.type(await screen.findByTestId('col-label-en'), 'Order link');
    expect(screen.getByTestId('col-ar-missing')).toBeInTheDocument();
    await u.type(screen.getByTestId('col-label-ar'), 'رابط الطلب');
    expect(screen.queryByTestId('col-ar-missing')).not.toBeInTheDocument();
  });
});
