import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/** 2786: the width dialog of Settings > Register columns. Complements columnWidth.test.tsx (stacked on it). */
beforeEach(() => resetRegisterColumns());
const open = () => renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
const openDialog = async () => {
  const btn = (await screen.findAllByTestId(/^regcols-width-edit-/))[0]!;
  const code = btn.getAttribute('data-testid')!.replace('regcols-width-edit-', '');
  await userEvent.setup().click(btn);
  return code;
};

describe('column list width dialog', () => {
  it('keeps Save disabled for a width that is not a whole number from 80 to 600', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    await openDialog();
    const input = await screen.findByTestId('column-width-input');
    await u.type(screen.getByTestId('column-width-reason'), 'Checking the limits of the width');
    for (const bad of ['79', '601', '12.5', 'abc', '-100']) {
      await u.clear(input);
      await u.type(input, bad);
      expect(screen.getByTestId('column-width-submit'), bad).toBeDisabled();
    }
    for (const good of ['80', '600', '150']) {
      await u.clear(input);
      await u.type(input, good);
      expect(screen.getByTestId('column-width-submit'), good).toBeEnabled();
    }
  }, 30_000);

  it('an empty width clears the setting and the column shows the dash again', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    const code = await openDialog();
    await u.type(await screen.findByTestId('column-width-input'), '300');
    await u.type(screen.getByTestId('column-width-reason'), 'Set a width first');
    await u.click(screen.getByTestId('column-width-submit'));
    await waitFor(() => expect(screen.getByTestId(`regcols-width-${code}`)).toHaveTextContent('300'));
    await u.click(screen.getByTestId(`regcols-width-edit-${code}`));
    const input = await screen.findByTestId('column-width-input');
    expect(input).toHaveValue('300');
    await u.clear(input);
    await u.type(screen.getByTestId('column-width-reason'), 'Back to the default width');
    await u.click(screen.getByTestId('column-width-submit'));
    await waitFor(() => expect(screen.getByTestId(`regcols-width-${code}`)).toHaveTextContent('—'));
  }, 30_000);
});
