/** The kind of a state decides its colour everywhere (one place, so a chip never differs between lists). */
export type StateKind = 'open' | 'wait' | 'done' | 'late' | 'lock';
export const STATE_KINDS: StateKind[] = ['open', 'wait', 'done', 'late', 'lock'];

export const KIND_TONE: Record<StateKind, string> = {
  open: 'bg-openBg text-openInk',
  wait: 'bg-waitBg text-waitInk',
  done: 'bg-doneBg text-doneInk',
  late: 'bg-lateBg text-lateInk',
  lock: 'bg-lockBg text-lockInk',
};

const HINTS: Array<[RegExp, StateKind]> = [
  [/\b(approved|accepted|closed|complete[d]?|done|signed|paid|passed)\b/i, 'done'],
  [/\b(rejected|void(ed)?|cancel+ed|failed|overdue|late|expired)\b/i, 'late'],
  [/\b(draft|entry|superseded|archived|locked|frozen|na|n\/a)\b/i, 'lock'],
  [/\b(pending|waiting|due|deferred|on hold|in review|review)\b/i, 'wait'],
  [/\b(open|in progress|started|generated|in approval|submitted|active)\b/i, 'open'],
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
