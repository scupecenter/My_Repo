/**
 * Paste-names (C5-16, migration 10563): the kinds a pasted name list can be staged as, and the
 * parser the intake preview feeds after splitPastedColumns reduced a multi-column paste to one
 * column. One name per line; blank lines drop; at most 500 names (the paste cap).
 */
export type PasteKind = 'site' | 'contractor' | 'user' | 'stakeholder' | 'risk';

export const PASTE_NAME_CAP = 500;

export function parsePastedNames(text: string, _kind: PasteKind, cap = PASTE_NAME_CAP): string[] {
  return text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, cap);
}
