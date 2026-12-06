import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** SL-2 (contractor cards in the shared bar): dirty, invalid, discard and read-only states. Stacked on contractorBar.test.tsx. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });

describe('contractor performance card in the bar', () => {
  it('a change enables Save, an out-of-range value disables it again, and Discard restores the value', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open();
    const bar = await screen.findByTestId('settings-bar');
    const input = await screen.findByTestId('cperf-min_sample');
    const start = (input as HTMLInputElement).value;
    expect(await within(bar).findByTestId('cperf-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, '7');
    expect(within(bar).getByTestId('cperf-save')).toBeEnabled();
    await u.clear(input);
    await u.type(input, '0');
    expect(within(bar).getByTestId('cperf-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, '101');
    expect(within(bar).getByTestId('cperf-save')).toBeDisabled();
    await u.click(screen.getByTestId('settings-bar-discard-cperf'));
    expect(screen.getByTestId('cperf-min_sample')).toHaveValue(Number(start));
    expect(within(bar).getByTestId('cperf-save')).toBeDisabled();
  });

  it('a card that is not dirty leaves the other two cards untouched', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open();
    const bar = await screen.findByTestId('settings-bar');
    await u.clear(await screen.findByTestId('cperf-min_sample'));
    await u.type(screen.getByTestId('cperf-min_sample'), '9');
    expect(within(bar).getByTestId('cperf-save')).toBeEnabled();
    expect(within(bar).getByTestId('cr-save')).toBeDisabled();
    expect(within(bar).getByTestId('cscore-save')).toBeDisabled();
  });
});
