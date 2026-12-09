import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ManualItems } from './ManualItems';

/** FINAL-D3 (places): the same alerts strip on the Project Status manual items page. */
describe('alerts strip on the Project Status manual items page', () => {
  it('shows under the page header', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard/manual-items" element={<ManualItems />} /></Routes>, { route: '/dashboard/manual-items' });
    expect(await screen.findByTestId('dash-alerts-strip')).toBeInTheDocument();
  });
});
