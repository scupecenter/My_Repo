import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { resetDailyPlanMock } from '@/mocks/handlers.dailyPlan';
import { renderApp, signIn } from '@/test/utils';

// LNK-16 (contract 0.15.4681, migration 4681): a row of the Daily Plan names the register record it works on, while the
// interface feature daily_plan_links is on (Settings > Screens > Interface). The record id is pasted (a number picker is not part of this version).
const DAY = '2026-11-22'; // a Sunday (working day)
const RECORD = '11111111-1111-4111-8111-111111111111';

const linksOn = async (on: boolean) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { daily_plan_links: { enabled: on } }, reason: 'test' } });
};

beforeEach(() => resetDailyPlanMock());

describe('Daily Plan record link (LNK-16)', () => {
  it('hides the record link while the feature is off', async () => {
    await signIn('pm');
    await linksOn(false);
    renderApp(<App />, { route: `/my-work/daily-plan?date=${DAY}` });
    expect(await screen.findByTestId('daily-plan-row-TR101')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-plan-link-btn-TR101')).toBeNull();
    expect(screen.queryByTestId('daily-plan-link-TR101')).toBeNull();
  });

  it('sets, shows and clears the record of a row while the feature is on', async () => {
    await signIn('pm');
    await linksOn(true);
    const u = userEvent.setup();
    renderApp(<App />, { route: `/my-work/daily-plan?date=${DAY}` });
    expect(await screen.findByTestId('daily-plan-row-TR101')).toBeInTheDocument();

    await u.click(await screen.findByTestId('daily-plan-link-btn-TR101'));
    const dlg = await screen.findByTestId('daily-plan-link-dialog');
    await u.selectOptions(within(dlg).getByTestId('daily-plan-link-register'), 'procurement');
    await u.type(within(dlg).getByTestId('daily-plan-link-record'), RECORD);
    await u.click(within(dlg).getByTestId('daily-plan-link-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('daily-plan-link-dialog')).toBeNull());
    expect(await screen.findByTestId('daily-plan-link-TR101')).toBeInTheDocument();

    // reopen: the current link shows; clearing the record id clears the link
    await u.click(screen.getByTestId('daily-plan-link-btn-TR101'));
    const dlg2 = await screen.findByTestId('daily-plan-link-dialog');
    expect(within(dlg2).getByTestId('daily-plan-link-current')).toBeInTheDocument();
    await u.clear(within(dlg2).getByTestId('daily-plan-link-record'));
    await u.click(within(dlg2).getByTestId('daily-plan-link-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('daily-plan-link-TR101')).toBeNull());
  });

  it('refuses a record id that is not an id, and a record without its register', async () => {
    await signIn('pm');
    await linksOn(true);
    const u = userEvent.setup();
    renderApp(<App />, { route: `/my-work/daily-plan?date=${DAY}` });
    expect(await screen.findByTestId('daily-plan-row-TR101')).toBeInTheDocument();

    await u.click(await screen.findByTestId('daily-plan-link-btn-TR101'));
    const dlg = await screen.findByTestId('daily-plan-link-dialog');
    await u.type(within(dlg).getByTestId('daily-plan-link-record'), 'not-an-id');
    await u.click(within(dlg).getByTestId('daily-plan-link-dialog-submit'));
    expect(await within(dlg).findByTestId('daily-plan-link-dialog-error')).toBeInTheDocument();

    await u.clear(within(dlg).getByTestId('daily-plan-link-record'));
    await u.type(within(dlg).getByTestId('daily-plan-link-record'), RECORD);
    await u.click(within(dlg).getByTestId('daily-plan-link-dialog-submit'));
    expect(await within(dlg).findByTestId('daily-plan-link-dialog-error')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-plan-link-TR101')).toBeNull();
  });
});
