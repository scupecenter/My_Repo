import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CompanyRecords } from './CompanyRecords';
import { SettingsRoutes } from './settings/Settings';

/** The contractor hub on the company page and its settings (migration 1045, contract 0.15.1045). */
const PARTY = '33333333-3333-4333-8333-333333333333';
const page = () => renderApp(<Routes><Route path="/companies/:id" element={<CompanyRecords />} /></Routes>, { route: `/companies/${PARTY}` });

describe('Contractor hub', () => {
  it('shows every card from the definition, with the counts of the keys set in Settings', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('contractor-hub');
    for (const k of ['orders', 'teams', 'score', 'docs', 'snags', 'issues', 'ncr', 'delay']) expect(await screen.findByTestId(`ch-card-${k}`)).toBeInTheDocument();
    expect(await screen.findByTestId('ch-orders-linked')).toHaveTextContent('2');
    expect(screen.getByTestId('ch-teams-tasks')).toHaveTextContent('4');
    expect(screen.getByTestId('ch-ncr-linked')).toHaveTextContent('0');
  });

  it('Settings hides a card and changes the register keys of a count card, with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/contractor-hub' });
    await screen.findByTestId('page-chs');
    expect(screen.getByTestId('chs-save')).toBeDisabled();
    await u.click(screen.getByTestId('chs-widget-snags'));
    await u.clear(screen.getByTestId('chs-keys-ncr'));
    await u.type(screen.getByTestId('chs-keys-ncr'), 'ncr, incidents');
    await u.click(screen.getByTestId('chs-save'));
    await u.type(await screen.findByTestId('chs-dialog-reason'), 'Hub rules');
    await u.click(screen.getByTestId('chs-dialog-submit'));
    const s = await api.get<{ sections: { contractor_hub: { widgets: Record<string, boolean>; keys: Record<string, string[]> } } }>('/settings/ui-features');
    expect(s.sections.contractor_hub.widgets.snags).toBe(false);
    expect(s.sections.contractor_hub.keys.ncr).toEqual(['ncr', 'incidents']);
  });
});
