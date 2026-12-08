/**
 * FR-4 (contract 0.15.1382, spec docs/plans/specs/fr4-state-model-kind-column.md): the one state model.
 * A state kind is one of seven fixed values (owner answers 2026-12-01: seven kinds, global colours only,
 * a fixed table for the states that have no list). A list value carries its kind from the server
 * (Settings > Lists); a state that has no list value maps to a kind through SYSTEM_STATE_KIND.
 * The tone of a kind is chosen here once; local tone maps in pages are refused by tools/check-tone-maps.sh.
 */
export const STATE_KINDS = ['open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral'] as const;
export type StateKind = (typeof STATE_KINDS)[number];

export const isStateKind = (v: unknown): v is StateKind =>
  typeof v === 'string' && (STATE_KINDS as readonly string[]).includes(v);

/** The tone of each kind: the only place these classes are chosen. */
export const KIND_TONE: Record<StateKind, string> = {
  open: 'bg-openBg text-openInk',
  progress: 'bg-openBg text-openInk',
  waiting: 'bg-waitBg text-waitInk',
  done: 'bg-doneBg text-doneInk',
  late: 'bg-lateBg text-lateInk',
  rejected: 'bg-lateBg text-lateInk',
  neutral: 'bg-lockBg text-lockInk',
};

/** The kind of the states that have no list value (record state, batch and job states). */
export const SYSTEM_STATE_KIND: Record<string, StateKind> = {
  // register record state (the approval ladder)
  entry: 'open',
  in_review: 'progress',
  in_approval: 'waiting',
  approved: 'done',
  rejected: 'rejected',
  voided: 'neutral',
};

/** The kind of a state code that has no list; an unknown code is neutral. */
export const kindOfState = (code: string): StateKind => SYSTEM_STATE_KIND[code] ?? 'neutral';

/** A readable ink on an arbitrary value colour: dark on a light colour, white on a dark one (the same rule as FieldValue). */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'var(--ink)';
  const n = parseInt(m[1]!, 16);
  const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.6 ? '#1f2937' : '#ffffff';
}

/** The tone of a code through a kind map; undefined when the code has no kind (keeps a page's fallback). */
export const toneFor = (m: Record<string, StateKind>, code: string | null | undefined): string | undefined => {
  const k = code ? m[code] : undefined;
  return k ? KIND_TONE[k] : undefined;
};
