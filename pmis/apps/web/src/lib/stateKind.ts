// State kinds (L4-4, v2 wave 0, decision 23 / m-11, m-12, m-13, P4-4). The stored kind is the closed
// eight: open, progress, waiting, done, late, rejected, neutral, lock — migration 99995 adds the kind
// column to list_values and backfills it from the names (wait -> waiting; progress and rejected are
// re-inferred; lock stays lock with its distinct colour). The old web set knew five kinds only
// (open/wait/done/late/lock); 'wait' is gone — any saved 'wait' is read as 'waiting'.
//
// A kind is NEVER colour alone (m-13): every chip carries an icon and a text label, and the tones keep
// at least 3:1 against the land in both themes (the --state-*-bg/fg pairs in tokens.css). Overrides
// (migration 99996, setting state_kinds.colours) apply at runtime through resolveKindTone(); an override
// is a single #rrggbb background, and textOn() picks the readable ink for it.

/** The kind of a state decides its colour everywhere (one place, so a chip never differs between lists). */
export type StateKind =
  | 'open'
  | 'progress'
  | 'waiting'
  | 'done'
  | 'late'
  | 'rejected'
  | 'neutral'
  | 'lock';

// PMO kinds (P4-4): named colours in the state_kinds.colours setting; the stored kind column does not
// hold them — they live in the colours map and in these constants. Health: on-track / at-risk / late.
// Gate outcome: pass / conditional / kill. Risk level: low / medium / high / critical.
type PmoStateKind =
  | 'pmo_on_track'
  | 'pmo_at_risk'
  | 'pmo_late'
  | 'pmo_gate_pass'
  | 'pmo_gate_conditional'
  | 'pmo_gate_kill'
  | 'pmo_risk_low'
  | 'pmo_risk_medium'
  | 'pmo_risk_high'
  | 'pmo_risk_critical';

export type AnyStateKind = StateKind | PmoStateKind;

export const STATE_KINDS: readonly StateKind[] = [
  'open',
  'progress',
  'waiting',
  'done',
  'late',
  'rejected',
  'neutral',
  'lock',
];

const PMO_STATE_KINDS: readonly PmoStateKind[] = [
  'pmo_on_track',
  'pmo_at_risk',
  'pmo_late',
  'pmo_gate_pass',
  'pmo_gate_conditional',
  'pmo_gate_kill',
  'pmo_risk_low',
  'pmo_risk_medium',
  'pmo_risk_high',
  'pmo_risk_critical',
];

export const ALL_STATE_KINDS: readonly AnyStateKind[] = [...STATE_KINDS, ...PMO_STATE_KINDS];

const isStateKind = (k: string): k is StateKind => (STATE_KINDS as readonly string[]).includes(k);
const isPmoKind = (k: string): k is PmoStateKind => (PMO_STATE_KINDS as readonly string[]).includes(k);

// The shared default tone per kind (Tailwind classes over the tokens.css variables). progress uses the
// teal state tokens, rejected the orange state tokens (added by this PR), neutral the grey na tokens,
// lock the grey lock tones. A PMO kind reuses the base tone of its meaning: on-track/pass/low are done,
// at-risk/conditional/medium are waiting, late/high are late, kill is rejected, critical is late.
export const KIND_TONE: Record<StateKind, string> = {
  open: 'bg-openBg text-openInk',
  progress: 'bg-state-progress-bg text-state-progress-fg',
  waiting: 'bg-waitBg text-waitInk',
  done: 'bg-doneBg text-doneInk',
  late: 'bg-lateBg text-lateInk',
  rejected: 'bg-state-rejected-bg text-state-rejected-fg',
  neutral: 'bg-state-na-bg text-state-na-fg',
  lock: 'bg-lockBg text-lockInk',
};

export const PMO_KIND_TONE: Record<PmoStateKind, string> = {
  pmo_on_track: KIND_TONE.done,
  pmo_at_risk: KIND_TONE.waiting,
  pmo_late: KIND_TONE.late,
  pmo_gate_pass: KIND_TONE.done,
  pmo_gate_conditional: KIND_TONE.waiting,
  pmo_gate_kill: KIND_TONE.rejected,
  pmo_risk_low: KIND_TONE.done,
  pmo_risk_medium: KIND_TONE.waiting,
  pmo_risk_high: KIND_TONE.late,
  pmo_risk_critical: KIND_TONE.late,
};

// The non-colour mark: each kind has its own icon (a short text glyph) and its own label, so the
// meaning never depends on colour alone.
export const KIND_ICON: Record<AnyStateKind, string> = {
  open: '○',
  progress: '◐',
  waiting: '◔',
  done: '●',
  late: '▲',
  rejected: '✕',
  neutral: '–',
  lock: '■',
  pmo_on_track: '●',
  pmo_at_risk: '◔',
  pmo_late: '▲',
  pmo_gate_pass: '●',
  pmo_gate_conditional: '◐',
  pmo_gate_kill: '✕',
  pmo_risk_low: '●',
  pmo_risk_medium: '◔',
  pmo_risk_high: '▲',
  pmo_risk_critical: '✕',
};

export function normalizeKind(kind: string | null | undefined): AnyStateKind {
  if (!kind) return 'neutral';
  if (kind === 'wait') return 'waiting'; // pre-99995 inference; the column stores 'waiting'
  if (isStateKind(kind) || isPmoKind(kind)) return kind;
  return 'neutral';
}

// The same precedence as the 99995 backfill: rejected first, then done, late, lock, waiting,
// progress, open. 'in progress' and 'started' are progress now (they were open before); the rejected
// words are rejected now (they were late before).
const HINTS: Array<[RegExp, StateKind]> = [
  [/\b(rejected|void(ed)?|failed)\b/i, 'rejected'], // FR-4 (1382): cancelled stays neutral
  [/\b(approved|accepted|closed|complete[d]?|done|signed|paid|passed)\b/i, 'done'],
  [/\b(overdue|late|expired)\b/i, 'late'],
  [/\b(draft|entry|superseded|archived|locked|frozen|na|n\/a)\b/i, 'lock'],
  [/\b(pending|waiting|due|deferred|on hold|in review|review)\b/i, 'waiting'],
  [/\b(in progress|started)\b/i, 'progress'],
  [/\b(open|generated|in approval|submitted|active)\b/i, 'open'],
];

/** A suggested kind from a state name, shown as a suggestion in Settings and never applied silently. Undefined when the name says nothing. */
export function suggestKind(name: string): StateKind | undefined {
  const n = name.replace(/[_-]+/g, ' ').trim();
  for (const [re, k] of HINTS) if (re.test(n)) return k;
  return undefined;
}

/** States whose kind is not set: the Settings warning lists these. */
export function statesWithoutKind(states: Array<{ key: string; kind?: StateKind | null }>): string[] {
  return states.filter((s) => !s.kind).map((s) => s.key);
}

// The readable ink for an override background hex: dark ink on light colours, light ink on dark ones
// (relative luminance, WCAG). The override is a background only; this keeps the text at 4.5:1.
export function textOn(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'var(--ink)';
  const c = m[1];
  const lum = [0, 2, 4].map((i) => {
    const v = Number.parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const l = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
  return l > 0.179 ? '#1a1a1a' : '#ffffff';
}

type KindTone = { className: string; style?: { backgroundColor: string; color: string } };

// The effective tone for a kind: the override colour wins (inline style), otherwise the shared tone.
// overrides is the state_kinds.colours map (kind -> #rrggbb | null).
export function resolveKindTone(
  kind: string | null | undefined,
  overrides: Record<string, string | null> = {},
): KindTone {
  const k = normalizeKind(kind);
  const override = overrides[k];
  if (typeof override === 'string' && /^#[0-9a-f]{6}$/i.test(override)) {
    return { className: '', style: { backgroundColor: override, color: textOn(override) } };
  }
  const className = isPmoKind(k) ? PMO_KIND_TONE[k] : KIND_TONE[k as StateKind];
  return { className };
}
