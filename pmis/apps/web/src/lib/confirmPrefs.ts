/**
 * Confirmation preferences of the Settings redesign (spec decisions: "Show confirmations" per user, countdown length configurable).
 * `showConfirmations`: a per-user switch in Settings > Screens > Interface (default on). Only success tones are silenced, an error always shows.
 * `countdownSeconds`: the wait before OK is active on a high-risk confirmation (default 5, 0 turns it off).
 * Both are appearance dimensions of the server profile (migration 1390: own choice, else the organization default; show_confirmations, confirm_countdown),
 * cached in this browser with the rest of the appearance (lib/appearance.ts) so a reload does not flash. The older browser-only keys are the fallback
 * before the server value is known and for a browser that never reached the server.
 */
import { savedAppearance } from './appearance';

export const SHOW_CONFIRM_KEY = 'pmis.showConfirmations';
export const COUNTDOWN_KEY = 'pmis.confirmCountdown';
export const COUNTDOWN_DEFAULT = 5;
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
  const server = savedAppearance().confirm_countdown;
  if (server !== undefined) return Number(server);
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
