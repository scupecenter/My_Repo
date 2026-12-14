import { savedAppearance } from './appearance';

/**
 * The user's confirmation preferences (migration 9641): whether confirmations are shown, and how long a destructive
 * confirmation waits. One reader for every confirmation surface — the bulk guard, the destructive dialogs and, when it
 * lands, S2-3's CountdownConfirm — so there is no second implementation and no second default (0 = off).
 * Reads the cached appearance set (kept current by applyAppearance) rather than a profile query, so a dialog
 * rendered outside a QueryClientProvider still works and never crashes.
 */
export function useConfirmPrefs(): { showConfirmations: boolean; countdownSeconds: number } {
  const appearance = savedAppearance();
  const seconds = Number(appearance.confirm_countdown ?? '0');
  return {
    showConfirmations: appearance.show_confirmations !== 'off',
    countdownSeconds: Number.isFinite(seconds) && seconds > 0 ? Math.trunc(seconds) : 0,
  };
}

/**
 * Confirmation preferences of the Settings redesign (spec decisions: "Show confirmations" per user, countdown length configurable).
 * `showConfirmations`: a per-user switch in Settings > Screens > Interface (default on). Only success tones are silenced, an error always shows.
 * `countdownSeconds`: the wait before OK is active on a high-risk confirmation (default 0 = off, configurable).
 * Both are appearance dimensions of the server profile (migration 1390: own choice, else the organization default; show_confirmations, confirm_countdown),
 * cached in this browser with the rest of the appearance (lib/appearance.ts) so a reload does not flash. The older browser-only keys are the fallback
 * before the server value is known and for a browser that never reached the server.
 */

export const SHOW_CONFIRM_KEY = 'pmis.showConfirmations';
export const COUNTDOWN_KEY = 'pmis.confirmCountdown';
export const COUNTDOWN_DEFAULT = 0; // main default (migration 9641): 0 = off until configured
export const COUNTDOWN_MAX = 30;

export function showConfirmations(): boolean {
  const server = savedAppearance().show_confirmations;
  if (server) return server !== 'off';
  try { return localStorage.getItem(SHOW_CONFIRM_KEY) !== 'off'; } catch { return true; }
}
export function setShowConfirmations(on: boolean): void {
  try { localStorage.setItem(SHOW_CONFIRM_KEY, on ? 'on' : 'off'); } catch { /* storage blocked: the default stays */ }
}
export function countdownSeconds(): number {
  const bounded = (raw: string | null | undefined): number => {
    if (raw === null || raw === undefined) return COUNTDOWN_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(COUNTDOWN_MAX, Math.max(0, Math.trunc(n))) : COUNTDOWN_DEFAULT;
  };
  const server = savedAppearance().confirm_countdown;
  if (server !== undefined) return bounded(server);
  try { return bounded(localStorage.getItem(COUNTDOWN_KEY)); } catch { return COUNTDOWN_DEFAULT; }
}
export function setCountdownSeconds(n: number): void {
  try { localStorage.setItem(COUNTDOWN_KEY, String(Math.min(COUNTDOWN_MAX, Math.max(0, Math.round(n))))); } catch { /* storage blocked */ }
}
