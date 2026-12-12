import { useMyProfile } from '@/api/profile';

/**
 * The user's confirmation preferences (migration 10180): whether confirmations are shown, and how long a destructive
 * confirmation waits. One reader for every confirmation surface — the bulk guard, the destructive dialogs and, when it
 * lands, S2-3's CountdownConfirm — so there is no second implementation and no second default (5 seconds).
 */
export function useConfirmPrefs(): { showConfirmations: boolean; countdownSeconds: number } {
  const q = useMyProfile();
  const appearance = (q.data?.appearance ?? {}) as unknown as { show_confirmations?: string; confirm_countdown?: string };
  const seconds = Number(appearance.confirm_countdown ?? '5');
  return {
    showConfirmations: appearance.show_confirmations !== 'off',
    countdownSeconds: Number.isFinite(seconds) && seconds > 0 ? Math.trunc(seconds) : 0,
  };
}
