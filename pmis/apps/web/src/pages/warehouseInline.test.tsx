import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

describe('Warehouse items inline edit (E5)', () => {
  it('edits the category in place with a reason, and asks for the reason first', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse', locale: 'en' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-inline-ANT-900-category-open'));
    await u.clear(screen.getByTestId('wh-inline-ANT-900-category-input'));
    await u.type(screen.getByTestId('wh-inline-ANT-900-category-input'), 'Radio');
    await u.click(screen.getByTestId('wh-inline-ANT-900-category-save'));
    expect(await screen.findByTestId('wh-inline-ANT-900-category-error')).toBeInTheDocument();
    await u.type(screen.getByTestId('wh-inline-ANT-900-category-reason'), 'regroup');
    await u.click(screen.getByTestId('wh-inline-ANT-900-category-save'));
    expect(await screen.findByTestId('wh-inline-ANT-900-category-open')).toHaveTextContent('Radio');
  }, 15_000);

  it('cancels with Escape and saves nothing', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse', locale: 'en' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-inline-ANT-900-category-open'));
    await u.type(screen.getByTestId('wh-inline-ANT-900-category-input'), 'zzz{Escape}');
    expect(screen.queryByTestId('wh-inline-ANT-900-category-editor')).not.toBeInTheDocument();
    expect(screen.getByTestId('wh-inline-ANT-900-category-open')).not.toHaveTextContent('zzz');
  });
});
