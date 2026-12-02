import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** U-12 step 1 (0.15.3950): the Rules registry reads only. */
describe('Rules registry (0.15.3950)', () => {
  it('lists the rules, filters by kind, opens an editor link and shows the fire log', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/rules-registry' });
    await screen.findByTestId('rules-registry');
    expect(await screen.findByTestId('rr-total')).toHaveTextContent('3');
    expect(screen.getByTestId('rr-open-alert_rule-00000000-0000-4000-8000-0000000c0001')).toHaveAttribute('href', '/admin/settings/alerts/rules');
    expect(screen.getByTestId('rr-row-template_task_rule-T1')).toHaveTextContent(en.rulesRegistry.no_editor);
    await u.click(screen.getByTestId('rr-fires-00000000-0000-4000-8000-0000000c0001'));
    expect(await screen.findByTestId('rr-fire-log')).toHaveTextContent('2026-W48');
    await u.selectOptions(screen.getByTestId('rr-kind'), 'scope_flag');
    expect(await screen.findByTestId('rr-total')).toHaveTextContent('1');
  }, 30_000);

  it('has English and Arabic wording for every kind', () => {
    for (const k of Object.keys(en.rulesRegistry.kind)) expect((ar.rulesRegistry.kind as Record<string, string>)[k], k).toBeTruthy();
    for (const k of ['title', 'intro', 'empty', 'open', 'fires']) {
      expect((en.rulesRegistry as Record<string, unknown>)[k]).toBeTruthy();
      expect((ar.rulesRegistry as Record<string, unknown>)[k]).toBeTruthy();
    }
  });
});
