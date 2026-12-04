import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** 0.15.4099 (migration 4099, LNK-S4): a block rule is opt-in and starts switched off. */
describe('Task block rules (0.15.4099)', () => {
  it('adds a rule that starts switched off', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/block-rules' });
    await screen.findByTestId('task-block-links');
    expect(screen.getByTestId('tbl-empty')).toBeInTheDocument();
    await u.selectOptions(await screen.findByTestId('tbl-register'), 'procurement');
    await u.type(screen.getByTestId('tbl-code'), 'T-100');
    expect(screen.getByTestId('tbl-add')).toBeDisabled();
    await u.type(screen.getByTestId('tbl-reason'), 'wait for pending records');
    await u.click(screen.getByTestId('tbl-add'));
    const row = await screen.findByTestId(/^tbl-row-/);
    expect((row.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
  });
  it('has the English and Arabic text', () => {
    for (const d of [en, ar] as unknown as { taskBlockLinks: Record<string, unknown>; blocked: Record<string, unknown> }[]) {
      expect(d.taskBlockLinks.title).toBeTruthy();
      expect(d.taskBlockLinks.add).toBeTruthy();
      expect(d.blocked.kind_linked_register_pending).toBeTruthy();
    }
  });
});
