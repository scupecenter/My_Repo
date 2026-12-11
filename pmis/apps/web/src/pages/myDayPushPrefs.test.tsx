import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDayPushPrefs } from '@/components/MyDayPushPrefs';
import type { MyDayPushPrefs as Prefs } from '@/api/myDayPush';

/** C5-15 (0.15.10562): push notifications specific to the My Day page — one switch per box, all off by default. */
const fixture = vi.hoisted(() => ({
  prefs: { version: 0, boxes: { late: false, due_today: false, awaiting_my_approval: false, mentions: false } } as Prefs,
  saved: null as { boxes: Partial<Prefs['boxes']>; version: number } | null,
}));
vi.mock('@/api/myDayPush', () => ({
  useMyDayPushPrefs: () => ({ data: fixture.prefs, isLoading: false, error: null }),
  useSaveMyDayPushPrefs: () => ({
    isPending: false,
    mutate: (v: { boxes: Partial<Prefs['boxes']>; version: number }, opts?: { onSuccess?: () => void }) => {
      fixture.saved = v;
      fixture.prefs = { version: v.version + 1, boxes: { ...fixture.prefs.boxes, ...v.boxes } };
      opts?.onSuccess?.();
    },
  }),
}));

const prefs = () => renderApp(<Routes><Route path="/x" element={<MyDayPushPrefs />} /></Routes>, { route: '/x' });

describe('C5-15: the My Day push switches', () => {
  it('shows one switch per box, all off by default, and saves the switch that is turned on', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    prefs();
    const el = await screen.findByTestId('my-day-push-prefs');
    expect(el).toBeInTheDocument();
    for (const b of ['late', 'due_today', 'awaiting_my_approval', 'mentions']) {
      expect(screen.getByTestId(`mdp-${b}`)).not.toBeChecked();
    }
    await u.click(screen.getByTestId('mdp-mentions'));
    await u.click(await screen.findByTestId('mdp-save'));
    expect(fixture.saved).toMatchObject({ version: 0, boxes: { mentions: true } });
  });
});
