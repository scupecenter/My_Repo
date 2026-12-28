/**
 * Batch 1C path A (AUTO-01/03/06/07/13/20/21/22, migration 999606): the pure
 * rules shared by the API save door, the condition builder and the tests.
 * The database evaluator in 999606 implements the same grammar; an operator
 * outside SUPPORTED_OPERATORS is refused at save (422) and never fires.
 * No imports: this module is unit-tested directly.
 */

export const SUPPORTED_OPERATORS = [
  'is', 'is_not', 'eq', 'ne', 'in', 'not_in', 'contains', 'not_contains',
  'empty', 'not_empty', 'lt', 'lte', 'gt', 'gte', 'between',
  'before', 'after', 'in_last_days', 'in_next_days',
] as const;
export type SupportedOperator = (typeof SUPPORTED_OPERATORS)[number];

export interface ConditionError { path: string; code: string; message: string }
export interface ConditionLeaf { field: string; operator: string; value?: unknown }
export type ConditionNode = ConditionLeaf | { op: 'and' | 'or'; items: ConditionNode[] };

const FIELD_RE = /^(subject\.[a-z][a-z0-9_]{0,60}|[fc]:[a-z][a-z0-9_]{0,60}|[a-z][a-z0-9_]{0,60})$/;

const isGroup = (x: unknown): x is { op: string; items: unknown[] } =>
  !!x && typeof x === 'object' && Array.isArray((x as { items?: unknown }).items);

/** Operator of a leaf: the saved-view grammar uses `operator`, the legacy flow grammar uses `op`. */
export const leafOperator = (leaf: Record<string, unknown>): string =>
  String(leaf.operator ?? leaf.op ?? '');

/** Every unsupported operator / malformed leaf in a conditions tree (empty = saveable). */
export function conditionErrors(tree: unknown, base = '/conditions'): ConditionError[] {
  if (tree === null || tree === undefined) return [];
  const out: ConditionError[] = [];
  const walk = (node: unknown, path: string, depth: number): void => {
    if (depth > 2) { out.push({ path, code: 'too_deep', message: 'Conditions nest 2 levels at most.' }); return; }
    if (isGroup(node)) {
      if (node.op !== 'and' && node.op !== 'or') out.push({ path: `${path}/op`, code: 'invalid', message: 'A condition group op is and or or.' });
      if (node.items.length > 20) out.push({ path: `${path}/items`, code: 'too_many', message: 'At most 20 conditions per group.' });
      node.items.forEach((it, i) => walk(it, `${path}/items/${i}`, depth + (isGroup(it) ? 1 : 0)));
      return;
    }
    if (!node || typeof node !== 'object') { out.push({ path, code: 'invalid', message: 'A condition is an object.' }); return; }
    const leaf = node as Record<string, unknown>;
    if (typeof leaf.field !== 'string' || !FIELD_RE.test(leaf.field)) {
      out.push({ path: `${path}/field`, code: 'invalid', message: 'A condition field is a register field code, f:<code> or subject.<field>.' });
    }
    const op = leafOperator(leaf);
    if (!(SUPPORTED_OPERATORS as readonly string[]).includes(op)) {
      out.push({ path: `${path}/operator`, code: 'invalid_operator', message: `${op || '(missing)'} is not an operator the automation evaluator supports.` });
    }
    if (op === 'between' && (!Array.isArray(leaf.value) || leaf.value.length !== 2)) {
      out.push({ path: `${path}/value`, code: 'invalid_value', message: 'between takes two values [from, to].' });
    }
    if ((op === 'in' || op === 'not_in') && (!Array.isArray(leaf.value) || leaf.value.length === 0)) {
      out.push({ path: `${path}/value`, code: 'invalid_value', message: 'in takes at least one value.' });
    }
  };
  walk(tree, base, 0);
  return out;
}

const asText = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);

const asNum = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const asDate = (v: unknown, today: string): string | null => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (v && typeof v === 'object' && (v as { rel?: unknown }).rel === 'today') {
    const off = Number((v as { offset?: unknown }).offset ?? 0);
    const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + off);
    return d.toISOString().slice(0, 10);
  }
  return null;
};

/**
 * Evaluate a conditions tree fail-closed: an unsupported operator, a missing
 * subject field or an unparsable value is `false`, never a fire.
 * `fields` is the source record (data merged with state/register_key/entity_id);
 * `subject` is the event subject for subject.<field> leaves.
 */
export function conditionsMatch(
  tree: unknown,
  fields: Record<string, unknown>,
  subject: Record<string, unknown> = {},
  today = new Date().toISOString().slice(0, 10),
): boolean {
  if (tree === null || tree === undefined) return true;
  if (conditionErrors(tree).length > 0) return false;
  const leafValue = (field: string): unknown => {
    if (field.startsWith('subject.')) return subject[field.slice(8)];
    if (field.startsWith('f:') || field.startsWith('c:')) return fields[field.slice(2)];
    return fields[field];
  };
  const evalLeaf = (leaf: Record<string, unknown>): boolean => {
    const op = leafOperator(leaf);
    const raw = leafValue(String(leaf.field));
    const text = asText(raw);
    const empty = text === null || text === '';
    switch (op) {
      case 'empty': return empty;
      case 'not_empty': return !empty;
      case 'is': case 'eq': return text !== null && text === asText(leaf.value);
      case 'is_not': case 'ne': return text !== asText(leaf.value);
      case 'in': return text !== null && (leaf.value as unknown[]).some((v) => asText(v) === text);
      case 'not_in': return !(text !== null && (leaf.value as unknown[]).some((v) => asText(v) === text));
      case 'contains': return text !== null && text.toLowerCase().includes(String(leaf.value ?? '').toLowerCase());
      case 'not_contains': return text === null || !text.toLowerCase().includes(String(leaf.value ?? '').toLowerCase());
      case 'lt': case 'lte': case 'gt': case 'gte': {
        const a = asNum(raw); const b = asNum(leaf.value);
        if (a === null || b === null) return false;
        return op === 'lt' ? a < b : op === 'lte' ? a <= b : op === 'gt' ? a > b : a >= b;
      }
      case 'between': {
        const [lo, hi] = leaf.value as unknown[];
        const n = asNum(raw); const a = asNum(lo); const b = asNum(hi);
        if (n !== null && a !== null && b !== null) return n >= a && n <= b;
        const d = asDate(raw, today); const da = asDate(lo, today); const db = asDate(hi, today);
        return d !== null && da !== null && db !== null && d >= da && d <= db;
      }
      case 'before': case 'after': case 'is_date': {
        const d = asDate(raw, today); const b = asDate(leaf.value, today);
        return d !== null && b !== null && (op === 'before' ? d < b : d > b);
      }
      case 'in_last_days': case 'in_next_days': {
        const d = asDate(raw, today); const days = asNum(leaf.value);
        if (d === null || days === null) return false;
        const diff = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
        return op === 'in_last_days' ? diff <= 0 && diff >= -days : diff >= 0 && diff <= days;
      }
      default: return false;
    }
  };
  const walk = (node: unknown): boolean => {
    if (isGroup(node)) {
      return node.op === 'or' ? node.items.some(walk) : node.items.every(walk);
    }
    return evalLeaf(node as Record<string, unknown>);
  };
  return walk(tree);
}

/**
 * Resolve {{source.<field>}}, {{source.entity_id}}, {{subject.<field>}},
 * {{today}} and {{today+N}} / {{today-N}} in a create/fill value.
 * A whole-string template keeps the source value's JSON type.
 */
export function resolveTemplate(
  value: unknown,
  source: Record<string, unknown>,
  subject: Record<string, unknown> = {},
  today = new Date().toISOString().slice(0, 10),
): unknown {
  if (typeof value !== 'string') return value;
  const whole = /^\{\{(source|subject)\.([a-z][a-z0-9_]*)\}\}$/.exec(value.trim());
  if (whole) {
    const bag = whole[1] === 'source' ? source : subject;
    return bag[whole[2]!] ?? null;
  }
  return value.replace(/\{\{(source|subject)\.([a-z][a-z0-9_]*)\}\}|\{\{today(?:([+-])(\d{1,4}))?\}\}/g,
    (_m, bagName: string | undefined, field: string | undefined, sign: string | undefined, days: string | undefined) => {
      if (bagName && field) {
        const bag = bagName === 'source' ? source : subject;
        return asText(bag[field]) ?? '';
      }
      if (!sign) return today;
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + (sign === '-' ? -1 : 1) * Number(days));
      return d.toISOString().slice(0, 10);
    });
}

/**
 * AUTO-03: the one canonical register occurrence. Every emitter spelling
 * (reg_emit_change_row, site_hub_source_event_trg, reg_lifecycle_event_trg)
 * of the same saved write maps to this key, so the outbox and the fire claim
 * each hold exactly one row. Lifecycle transitions keep their event word.
 */
export function canonicalRegisterOccurrence(
  entityId: string, versionNo: number, version: number, event: string,
): string {
  const lifecycle = ['approved', 'voided', 'submitted', 'rejected', 'triaged', 'closed', 'status_changed'];
  const word = lifecycle.includes(event) ? `:${event}` : '';
  return `register:${entityId}:v${versionNo}:${version}${word}`;
}

/** AUTO-21: a legacy alert rule / recipe as an ordinary automation flow body (converter, read-only source). */
export function convertLegacyRule(kind: 'alert_rule' | 'recipe', row: Record<string, unknown>): Record<string, unknown> {
  const code = String(row.code ?? row.id ?? 'legacy').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 61);
  const trigger = (row.trigger && typeof row.trigger === 'object')
    ? row.trigger as Record<string, unknown>
    : { kind: 'record_idle', register_key: row.register_key ?? null, state: row.state ?? 'entry', days: Number(row.days ?? 7) };
  const actions = Array.isArray(row.actions) && row.actions.length > 0
    ? row.actions
    : [{ type: 'notify', audience: { type: 'system_admin' },
        title_en: String(row.name_en ?? row.title_en ?? code), title_ar: String(row.name_ar ?? row.title_ar ?? code),
        body_en: String(row.body_en ?? ''), body_ar: String(row.body_ar ?? '') }];
  return {
    code: `conv-${kind === 'alert_rule' ? 'alert' : 'recipe'}-${code}`.slice(0, 61),
    name_en: String(row.name_en ?? row.title_en ?? code),
    name_ar: String(row.name_ar ?? row.title_ar ?? code),
    trigger, conditions: row.conditions ?? null, actions, enabled: false,
    converted_from: { kind, id: row.id ?? null },
  };
}
