/**
 * Confirmation preferences of the Settings redesign (spec decisions: "Show confirmations" per user, countdown length configurable).
 * `showConfirmations`: a per-user switch in Settings > Screens > Interface (default on). Only success tones are silenced, an error always shows.
 * `countdownSeconds`: the wait before OK is active on a high-risk confirmation (default 5, 0 turns it off).
 * Both are kept in this browser until the server keys (migration 1390 per user, 1400 organization) are wired by the settings PR.
 */
export const SHOW_CONFIRM_KEY = 'pmis.showConfirmations';
export const COUNTDOWN_KEY = 'pmis.confirmCountdown';
export const COUNTDOWN_DEFAULT = 5;
export const COUNTDOWN_MAX = 30;

export function showConfirmations(): boolean {
  try { return localStorage.getItem(SHOW_CONFIRM_KEY) !== 'off'; } catch { return true; }
}
export function setShowConfirmations(on: boolean): void {
  try { localStorage.setItem(SHOW_CONFIRM_KEY, on ? 'on' : 'off'); } catch { /* storage blocked: the default stays */ }
}
export function countdownSeconds(): number {
  try {
    const raw = localStorage.getItem(COUNTDOWN_KEY);
    if (raw === null) return COUNTDOWN_DEFAULT;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= COUNTDOWN_MAX ? n : COUNTDOWN_DEFAULT;
  } catch { return COUNTDOWN_DEFAULT; }
}
export function setCountdownSeconds(n: number): void {
  try { localStorage.setItem(COUNTDOWN_KEY, String(Math.min(COUNTDOWN_MAX, Math.max(0, Math.round(n))))); } catch { /* storage blocked */ }
}
