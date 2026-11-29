import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CompanyRecords } from './CompanyRecords';
import { SettingsRoutes } from './settings/Settings';

/** The HSE and quality hub on the company page and its settings (migration 1046, contract 0.15.1046). */
const PARTY = '33333333-3333-4333-8333-333333333333';

describe('HSE and quality hub', () => {
  it('shows every card from the definition, with the counts of the keys set in Settings', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/companies/:id" element={<CompanyRecords />} /></Routes>, { route: `/companies/${PARTY}` });
    await screen.findByTestId('hse-hub');
    for (const k of ['quality', 'snags', 'ncr', 'incidents', 'permits', 'inspections']) expect(await screen.findByTestId(`hh-card-${k}`)).toBeInTheDocument();
    expect(screen.getByTestId('hh-ncr-linked')).toHaveTextContent('0');
  });

  it('Settings hides a card, changes the register keys and the warning level, with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/hse-hub' });
    await screen.findByTestId('page-hss');
    expect(screen.getByTestId('hss-save')).toBeDisabled();
    await u.click(screen.getByTestId('hss-widget-permits'));
    await u.clear(screen.getByTestId('hss-keys-ncr'));
    await u.type(screen.getByTestId('hss-keys-ncr'), 'ncr, issues');
    await u.clear(screen.getByTestId('hss-warn'));
    await u.type(screen.getByTestId('hss-warn'), '25');
    await u.click(screen.getByTestId('hss-save'));
    await u.type(await screen.findByTestId('hss-dialog-reason'), 'Hub rules');
    await u.click(screen.getByTestId('hss-dialog-submit'));
    const s = await api.get<{ sections: { hse_hub: { widgets: Record<string, boolean>; keys: Record<string, string[]>; fail_warn_pct: number } } }>('/settings/ui-features');
    expect(s.sections.hse_hub.widgets.permits).toBe(false);
    expect(s.sections.hse_hub.keys.ncr).toEqual(['ncr', 'issues']);
    expect(s.sections.hse_hub.fail_warn_pct).toBe(25);
  });
});
