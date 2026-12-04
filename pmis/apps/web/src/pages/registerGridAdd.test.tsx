import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const App = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

async function openGrid(route: string) {
  await signIn('pm');
  renderApp(<App />, { route });
  await screen.findByTestId('register-list-card');
  const u = userEvent.setup();
  await u.click(screen.getByTestId('register-view'));
  await u.click(await screen.findByTestId('register-layout-grid'));
  await screen.findByTestId('register-grid');
  return u;
}

describe('Add row at the foot of the register grid (1107)', () => {
  it('adds a record from the row on a register that is not site scoped', async () => {
    const u = await openGrid('/registers/meetings');
    const row = await screen.findByTestId('reg-grid-add-row');
    expect(screen.getByTestId('reg-grid-add')).toBeDisabled();
    await u.type(within(row).getByTestId('reg-field-title'), 'Weekly review');
    expect(screen.getByTestId('reg-grid-add')).toBeEnabled();
    await u.click(screen.getByTestId('reg-grid-add'));
    await waitFor(() => expect(screen.queryByText(/Record added/)).toBeTruthy());
  }, 20_000);
  it('has no add row on a site scoped register', async () => {
    await openGrid('/registers/procurement');
    expect(screen.queryByTestId('reg-grid-add-row')).toBeNull();
  }, 20_000);
});
