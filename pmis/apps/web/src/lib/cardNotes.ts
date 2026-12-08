import { loadPref, savePref } from './localPref';

/** Notes on Dashboard cards (N-088). Kept in this browser, one per card and per user; they are shown on the card's PDF. */
export const CARD_NOTES_KEY = 'sham.dash.card_notes';
export const NOTE_MAX = 500;
export interface CardNote { text: string; at: string }
type Store = Record<string, Record<string, CardNote>>;

const read = (): Store => {
  const raw = loadPref<unknown>(CARD_NOTES_KEY, {});
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {};
};
export function getNote(user: string, card: string): CardNote | null {
  const n = read()[user]?.[card];
  return n && typeof n.text === 'string' && n.text ? n : null;
}
/** Saves the note (cut to NOTE_MAX); an empty text removes it. */
export function setNote(user: string, card: string, text: string, at = new Date().toISOString()): CardNote | null {
  const all = read();
  const mine = { ...(all[user] ?? {}) };
  const clean = text.trim().slice(0, NOTE_MAX);
  if (clean) mine[card] = { text: clean, at }; else delete mine[card];
  savePref(CARD_NOTES_KEY, { ...all, [user]: mine });
  return clean ? mine[card] : null;
}
