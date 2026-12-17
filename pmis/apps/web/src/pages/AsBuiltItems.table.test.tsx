import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { AsBuiltItems } from './AsBuiltItems';

/** FR-12 slice 2 batch 3: As-built items on the shared table (rows are role=row inside the -body group). */
describe('As-built items on the shared table', () => {
  it('lists the items as table rows', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/as-built/items" element={<AsBuiltItems />} /></Routes>, { route: '/as-built/items' });
    const row = await screen.findByTestId('asb-item-TE_ANT');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('asb-body')).toContainElement(row);
  });
});
