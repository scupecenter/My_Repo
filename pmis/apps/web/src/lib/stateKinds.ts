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

/** The tone of each kind: the only place these classes are chosen. Each kind has its own CSS variable pair
 *  (tokens.css, defaults = the shared palette), so a global override (Settings > Lists > State colours, 0.15.1384)
 *  recolours one kind without touching the others: applyKindColours sets the pair on the root element. */
export const KIND_TONE: Record<StateKind, string> = {
  open: 'bg-kopenBg text-kopenInk',
  progress: 'bg-kprogBg text-kprogInk',
  waiting: 'bg-kwaitBg text-kwaitInk',
  done: 'bg-kdoneBg text-kdoneInk',
  late: 'bg-klateBg text-klateInk',
  rejected: 'bg-krejBg text-krejInk',
  neutral: 'bg-kneutBg text-kneutInk',
};

/** The CSS variable pair of each kind (the background and the ink on it). */
export const KIND_VARS: Record<StateKind, [string, string]> = {
  open: ['--kopenBg', '--kopenInk'],
  progress: ['--kprogBg', '--kprogInk'],
  waiting: ['--kwaitBg', '--kwaitInk'],
  done: ['--kdoneBg', '--kdoneInk'],
  late: ['--klateBg', '--klateInk'],
  rejected: ['--krejBg', '--krejInk'],
  neutral: ['--kneutBg', '--kneutInk'],
};

/** Applies the global overrides (null = back to the shared default) to the root element. */
export function applyKindColours(colours: Partial<Record<StateKind, string | null>>, root: HTMLElement = document.documentElement): void {
  for (const k of STATE_KINDS) {
    const c = colours[k];
    if (c) {
      root.style.setProperty(KIND_VARS[k][0], c);
      root.style.setProperty(KIND_VARS[k][1], inkOn(c));
    } else {
      root.style.removeProperty(KIND_VARS[k][0]);
      root.style.removeProperty(KIND_VARS[k][1]);
    }
  }
}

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

/** The overall status of a site (Sites list, Site page, Site Master grid): one map instead of one per page. */
export const SITE_STATUS_KIND: Record<string, StateKind> = { completed: 'done', in_progress: 'open', on_hold: 'waiting', not_started: 'neutral', cancelled: 'rejected' };

/** The lifecycle status of a Library document (Archive, site documents card). */
export const LIBRARY_STATUS_KIND: Record<string, StateKind> = {
  due: 'waiting', generated: 'open', signed_uploaded: 'progress', in_review: 'progress', approved: 'done', rejected: 'rejected', superseded: 'neutral',
};

/** A suggested kind from the code or label of a list value (shown in Settings > Lists, never applied silently); undefined when nothing matches. */
export function suggestKind(code: string, label: string): StateKind | undefined {
  const t = `${code} ${label}`.toLowerCase();
  if (/(reject|declin|refus|fail|cancel|void)/.test(t)) return 'rejected';
  if (/(overdue|late|delay|expired|breach)/.test(t)) return 'late';
  if (/(approv|complet|done|closed|paid|accept|delivered|finish)/.test(t)) return 'done';
  if (/(wait|pending|hold|blocked|await)/.test(t)) return 'waiting';
  if (/(progress|review|ongoing|active|started|working)/.test(t)) return 'progress';
  if (/(open|new|draft|entry|planned|due)/.test(t)) return 'open';
  return undefined;
}
