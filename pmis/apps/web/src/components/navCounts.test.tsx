import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { db, save } from '@/mocks/db';
import { SEEN_REGISTERS } from '@/mocks/handlers.registers';
import { renderApp, signIn } from '@/test/utils';

const turn = (enabled: boolean) => {
  db().cfg.uiFeatures = { sections: { ...UI_FEATURES_SEED, nav_counts: { enabled } } as never, version: 1 } as never;
  save();
};

describe('Register menu counters (ENG-17, 0.15.1459)', () => {
  it('shows nothing while the setting is off', async () => {
    turn(false);
    SEEN_REGISTERS.clear();
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    await screen.findByTestId('nav-gecol');
    expect(screen.queryByTestId('gecol-badge')).toBeNull();
  });

  it('counts per register, rolls up on a folded group', async () => {
    turn(true);
    SEEN_REGISTERS.clear();
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    expect((await screen.findByTestId('gecol-badge')).textContent).toBe('2');
    expect(screen.queryByTestId('nav-group-count-registers')).toBeNull();
    await userEvent.setup().click(screen.getByTestId('nav-group-toggle-registers'));
    await waitFor(() => expect(Number(screen.getByTestId('nav-group-count-registers').textContent)).toBeGreaterThanOrEqual(2));
  });

  it('opening a register keeps its counter until "mark all as seen", which clears it and leaves the others (item 27)', async () => {
    turn(true);
    SEEN_REGISTERS.clear();
    await signIn('pm');
    renderApp(<App />, { route: '/registers/procurement' });
    const chip = await screen.findByTestId('reg-new-count');
    expect(chip.textContent).toContain('2');
    expect(SEEN_REGISTERS.has('procurement')).toBe(false);
    await userEvent.setup().click(screen.getByTestId('reg-mark-all-seen'));
    await waitFor(() => expect(SEEN_REGISTERS.has('procurement')).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('procurement-badge')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('reg-new-count')).toBeNull());
    expect(screen.getByTestId('gecol-badge').textContent).toBe('2');
  });

  it('shows the warehouse counter on its /warehouse menu entry (item 27)', async () => {
    turn(true);
    SEEN_REGISTERS.clear();
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    await screen.findByTestId('gecol-badge');
    await waitFor(() => expect(screen.getByTestId('warehouse-badge').textContent).toBe('2'));
  });

  it('highlights the changed rows as new until the register is marked seen (item 27)', async () => {
    turn(true);
    SEEN_REGISTERS.clear();
    await signIn('pm');
    renderApp(<App />, { route: '/registers/procurement' });
    await screen.findByTestId('reg-new-count');
    const badges = await screen.findAllByTestId(/^reg-row-new-/);
    expect(badges.length).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getByTestId('reg-mark-all-seen'));
    await waitFor(() => expect(screen.queryAllByTestId(/^reg-row-new-/)).toHaveLength(0));
  });
});
