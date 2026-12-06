import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

describe('Warehouse items: the unified filter (decision 7/8 rollout)', () => {
  it('shows the + Filter control above the item table', async () => {
    await signIn('pm');
    renderApp(<Warehouse />, { route: '/warehouse' });
    expect(await screen.findByTestId('wh-item-table')).toBeInTheDocument();
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
  });
});
