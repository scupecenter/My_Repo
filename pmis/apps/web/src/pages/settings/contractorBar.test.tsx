import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

describe('SL-2: Contractors tab cards in the shared bar', () => {
  it('rules, performance thresholds and company score put Save in the bar, not in the card', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const bar = await screen.findByTestId('settings-bar');
    for (const id of ['cr-save', 'cperf-save', 'cscore-save']) {
      expect(await within(bar).findByTestId(id)).toBeDisabled();
      expect(screen.getAllByTestId(id)).toHaveLength(1);
    }
  });
});
