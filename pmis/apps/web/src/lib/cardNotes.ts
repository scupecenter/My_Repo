import { loadPref, savePref } from './localPref';

/**
 * Notes on Dashboard cards (N-088). UX-13 phase 1: the notes now live on the server, one per user and card (contract 0.15.1400, `GET/PUT /me/dashboard-card-notes`),
 * so they follow the user to another browser or device and are backed up. They are shown on the card's PDF.
 * The browser key below is the legacy store: it is only read, once, to move its notes to the server (idempotent import, the server copy wins).
 * LegacySync removes what the server holds (UX-13 phase 5).
 */
export const CARD_NOTES_KEY = 'pmis.dash.card_notes';
export const NOTE_MAX = 500;
export interface CardNote { text: string; at: string }
type Store = Record<string, Record<string, CardNote>>;

/** The notes this browser still holds for the user (legacy store), by card; empty when there are none. */
export function legacyNotes(user: string): Record<string, CardNote> {
  const raw = loadPref<unknown>(CARD_NOTES_KEY, {});
  const all: Store = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {};
  const mine = all[user];
  const out: Record<string, CardNote> = {};
  if (mine && typeof mine === 'object') {
    for (const [card, n] of Object.entries(mine)) {
      if (n && typeof n.text === 'string' && n.text.trim()) out[card] = { text: n.text.trim().slice(0, NOTE_MAX), at: typeof n.at === 'string' ? n.at : new Date(0).toISOString() };
    }
  }
  return out;
}

/** Removes from this browser the notes of the user that the server now holds (the card is in `onServer`); other users' notes and unmoved notes stay. */
export function dropLegacyNotes(user: string, onServer: Record<string, unknown>): void {
  const raw = loadPref<unknown>(CARD_NOTES_KEY, {});
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return;
  const all = { ...(raw as Store) };
  const mine = { ...(all[user] ?? {}) };
  for (const c of Object.keys(mine)) if (c in onServer) delete mine[c];
  if (Object.keys(mine).length) all[user] = mine; else delete all[user];
  if (Object.keys(all).length) savePref(CARD_NOTES_KEY, all); else { try { localStorage.removeItem(CARD_NOTES_KEY); } catch { /* blocked */ } }
}
