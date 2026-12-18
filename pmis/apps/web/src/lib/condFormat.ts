/**
 * Conditional formatting rules (decision 2026-11-28): a person's own rules per table, each "when this column's value meets this condition, colour the
 * cell (or the whole row)", for example "Due date more than 7 days past: red". Kept with the table's column prefs (this browser) and saved with a view.
 * Display only: the stored values and every check stay the same. The colours are the status tones the app already uses (late, wait, done, open).
 * Pure: no React here.
 */
import { rag, type RagThreshold } from './rag';

export const RULE_TONES = ['red', 'amber', 'green', 'blue', 'grey'] as const;
export type RuleTone = (typeof RULE_TONES)[number];
const RULE_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'contains', 'empty', 'notempty', 'days_past', 'days_ahead', 'rag'] as const;
export type RuleOp = (typeof RULE_OPS)[number];
export type FormatRule = { id: string; col: string; op: RuleOp; value?: string | number; tone: RuleTone; scope: 'cell' | 'row'; ctx?: string };
export const MAX_RULES = 20;
/** the kind of value a column holds, which decides the conditions offered */
export type RuleKind = 'number' | 'date' | 'text' | 'list';
export const OPS_OF: Record<RuleKind, RuleOp[]> = {
  number: ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'empty', 'notempty', 'rag'],
  date: ['days_past', 'days_ahead', 'empty', 'notempty'],
  text: ['contains', 'eq', 'ne', 'empty', 'notempty'],
  list: ['eq', 'ne', 'empty', 'notempty'],
};
export const needsValue = (op: RuleOp) => op !== 'empty' && op !== 'notempty' && op !== 'rag';
/** ENG-19 (0.15.4918): resolves the context of a 'rag' rule (the resolved catalogue of Settings > RAG thresholds). */
export type RagResolver = (ctx: string) => RagThreshold | undefined;
/** Tailwind classes of a tone: the app's own status backgrounds and inks */
export const TONE_CLASS: Record<RuleTone, string> = {
  red: 'bg-lateBg text-lateInk', amber: 'bg-waitBg text-waitInk', green: 'bg-doneBg text-doneInk', blue: 'bg-openBg text-openInk', grey: 'bg-card2 text-mute',
};

const isTone = (x: unknown): x is RuleTone => (RULE_TONES as readonly unknown[]).includes(x);
const isOp = (x: unknown): x is RuleOp => (RULE_OPS as readonly unknown[]).includes(x);

/** Only well-formed rules (a stored or saved value from another build is dropped, never trusted). */
export function cleanRules(x: unknown): FormatRule[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: FormatRule[] = [];
  for (const r of x.slice(0, MAX_RULES)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.col !== 'string' || !o.col || !isOp(o.op) || !isTone(o.tone)) continue;
    const value = typeof o.value === 'number' && Number.isFinite(o.value) ? o.value : typeof o.value === 'string' ? o.value.slice(0, 120) : undefined;
    if (needsValue(o.op) && (value === undefined || value === '')) continue;
    if (o.op === 'rag' && (typeof o.ctx !== 'string' || !o.ctx)) continue;
    out.push({ id: o.id.slice(0, 40), col: o.col.slice(0, 80), op: o.op, ...(needsValue(o.op) ? { value } : {}), tone: o.tone, scope: o.scope === 'row' ? 'row' : 'cell', ...(o.op === 'rag' ? { ctx: (o.ctx as string).slice(0, 60) } : {}) });
  }
  return out.length ? out : undefined;
}

const DAY = 86_400_000;
/** whole days from today to the date (negative = past), null when the value is not a date */
export function daysFromToday(v: unknown, now: Date): number | null {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(v) : null;
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((d.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY);
}
const blank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** The tone a 'rag' rule gives a value, or null when it does not colour (no resolver, no context, context off, value not numeric). */
function ragRuleTone(rule: FormatRule, v: unknown, resolve?: RagResolver): RuleTone | null {
  if (rule.op !== 'rag' || !rule.ctx || !resolve) return null;
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  if (!Number.isFinite(x)) return null;
  const tone = rag(x, resolve(rule.ctx));
  return tone === 'none' ? null : tone;
}

/** Does the value meet the rule's condition? `shown` is the text the cell shows (for "contains" and list labels). */
export function ruleMatches(rule: FormatRule, v: unknown, now: Date, shown?: string, resolve?: RagResolver): boolean {
  if (rule.op === 'rag') return ragRuleTone(rule, v, resolve) !== null;
  if (rule.op === 'empty') return blank(v);
  if (rule.op === 'notempty') return !blank(v);
  if (blank(v)) return false;
  const n = Number(rule.value);
  switch (rule.op) {
    case 'gt': case 'gte': case 'lt': case 'lte': {
      const x = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(x) || !Number.isFinite(n)) return false;
      return rule.op === 'gt' ? x > n : rule.op === 'gte' ? x >= n : rule.op === 'lt' ? x < n : x <= n;
    }
    case 'eq': case 'ne': {
      const same = (Array.isArray(v) ? v.map(String) : [String(v), ...(shown ? [shown] : [])]).some((s) => s.toLowerCase() === String(rule.value).toLowerCase());
      return rule.op === 'eq' ? same : !same;
    }
    case 'contains': return (shown ?? String(v)).toLowerCase().includes(String(rule.value).toLowerCase());
    case 'days_past': { const d = daysFromToday(v, now); return d !== null && Number.isFinite(n) && -d > n; }
    case 'days_ahead': { const d = daysFromToday(v, now); return d !== null && Number.isFinite(n) && d >= 0 && d <= n; }
    default: return false;
  }
}

/** The first rule of the column that the value meets (rules apply in the order the person listed them). */
export function cellRule(rules: readonly FormatRule[] | undefined, col: string, v: unknown, now: Date, shown?: string, resolve?: RagResolver): FormatRule | undefined {
  const r = rules?.find((x) => x.col === col && ruleMatches(x, v, now, shown, resolve));
  const tone = r && ragRuleTone(r, v, resolve);
  return tone ? { ...r!, tone } : r;
}
/** The first whole-row rule that a row meets. `valueOf` gives the value and shown text of a column of the row. */
export function rowRule(rules: readonly FormatRule[] | undefined, valueOf: (col: string) => { v: unknown; shown?: string }, now: Date, resolve?: RagResolver): FormatRule | undefined {
  const r = rules?.find((x) => x.scope === 'row' && (() => { const e = valueOf(x.col); return ruleMatches(x, e.v, now, e.shown, resolve); })());
  if (!r || r.op !== 'rag') return r;
  const tone = ragRuleTone(r, valueOf(r.col).v, resolve);
  return tone ? { ...r, tone } : undefined;
}

/** Inline colours of a tone for a grid cell or row (the app's own status tokens; inline so they win over the zebra and hover rows). */
export const TONE_STYLE: Record<RuleTone, { background: string; color: string }> = {
  red: { background: 'var(--lateBg)', color: 'var(--lateInk)' }, amber: { background: 'var(--waitBg)', color: 'var(--waitInk)' },
  green: { background: 'var(--doneBg)', color: 'var(--doneInk)' }, blue: { background: 'var(--openBg)', color: 'var(--openInk)' }, grey: { background: 'var(--card2)', color: 'var(--mute)' },
};

/** Built-in rule of the Risks register (RG-RSK): a next review date already past shows red, until the person saves rules of their own in the Layout panel. */
export const DEFAULT_REVIEW_RULE: FormatRule = { id: 'default-next-review', col: 'f:next_review_date', op: 'days_past', value: 0, tone: 'red', scope: 'cell' };
/** A closed risk needs no further review, so the built-in rule leaves it alone. */
export const isClosedRisk = (status: unknown) => typeof status === 'string' && status.trim().toLowerCase() === 'closed';

/** The kind of a column whose cells are plain text: all dates (YYYY-MM-DD at the start), all numbers, or text. Used by tables that do not know the type of a column. */
export function inferKind(texts: readonly string[]): RuleKind {
  const vals = texts.map((x) => (x ?? '').trim()).filter((x) => x !== '' && x !== '-');
  if (!vals.length) return 'text';
  if (vals.every((x) => /^\d{4}-\d{2}-\d{2}/.test(x))) return 'date';
  if (vals.every((x) => /^-?\d+(\.\d+)?%?$/.test(x))) return 'number';
  return 'text';
}
/** The value a rule looks at for a plain-text cell of the given kind (a number reads as a number, a date as its text). */
export function textValue(kind: RuleKind, text: string): unknown {
  const t = (text ?? '').trim();
  if (kind === 'number') { const n = Number(t.replace('%', '')); return t !== '' && Number.isFinite(n) ? n : undefined; }
  return t === '' || t === '-' ? undefined : t;
}
