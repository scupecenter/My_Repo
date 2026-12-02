import userEvent from '@testing-library/user-event';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { db } from '@/mocks/db';
import { UI_FEATURES_SEED, type UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { SitePlans } from './plans/SitePlans';

/** PM-1 (contract 0.15.2400): the plan sheets of a site, behind the plan_markup switch (default off). */
const setSwitch = (enabled: boolean) => {
  const d = db().cfg as unknown as { uiFeatures?: UiFeaturesSetting };
  d.uiFeatures = { sections: { ...structuredClone(UI_FEATURES_SEED), plan_markup: { enabled } } as UiFeaturesSetting['sections'], version: 1 } as UiFeaturesSetting;
};
const page = (route: string) => renderApp(<Routes><Route path="sites/:siteId/plans" element={<SitePlans />} /></Routes>, { route });

describe('Plan markup (PM-1)', () => {
  it('is off by default: the plans page says so and lists nothing', async () => {
    await signIn('pm');
    setSwitch(false);
    page('/sites/S1/plans');
    expect(await screen.findByTestId('plans-off')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-list')).toBeNull();
  });

  it('lists the sheets with their counts when on, and archives one only with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    setSwitch(true);
    page('/sites/S1/plans');
    const list = await screen.findByTestId('plan-list');
    const first = await within(list).findByText('Ground floor plan');
    expect(first).toBeInTheDocument();
    const li = first.closest('li') as HTMLElement;
    expect(li).toHaveTextContent('2');
    await u.click(within(li).getByRole('button', { name: /archive/i }));
    const dlg = await screen.findByTestId('plan-archive-dialog');
    expect(dlg).toBeInTheDocument();
    await u.click(within(dlg).getByRole('button', { name: /archive|save|confirm/i }));
    expect(screen.getByTestId('plan-archive-dialog')).toBeInTheDocument();
    await u.type(within(dlg).getByRole('textbox'), 'Superseded by revision B');
    await u.click(within(dlg).getByRole('button', { name: /archive|save|confirm/i }));
    await waitFor(() => expect(screen.queryByText('Ground floor plan')).toBeNull());
  });
});
