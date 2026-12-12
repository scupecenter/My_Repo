import { savedAppearance } from './appearance';

/**
 * The user's confirmation preferences (migration 9641): whether confirmations are shown, and how long a destructive
 * confirmation waits. One reader for every confirmation surface — the bulk guard, the destructive dialogs and, when it
 * lands, S2-3's CountdownConfirm — so there is no second implementation and no second default (5 seconds).
 * Reads the cached appearance set (kept current by applyAppearance) rather than a profile query, so a dialog
 * rendered outside a QueryClientProvider still works and never crashes.
 */
export function useConfirmPrefs(): { showConfirmations: boolean; countdownSeconds: number } {
  const appearance = savedAppearance();
  const seconds = Number(appearance.confirm_countdown ?? '5');
  return {
    showConfirmations: appearance.show_confirmations !== 'off',
    countdownSeconds: Number.isFinite(seconds) && seconds > 0 ? Math.trunc(seconds) : 0,
  };
}
