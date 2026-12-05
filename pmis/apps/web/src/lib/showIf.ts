/** Show-if rules of register columns (N-084). Pure helpers: the rule shape, its test against the record data, and the loop-safe lookup. */
export type ShowIf = { field: string; op: 'eq' | 'ne' | 'in' | 'filled' | 'empty'; value?: string | string[] };
type Data = Record<string, unknown>;

const text = (v: unknown): string => (Array.isArray(v) ? v.join(',') : v === undefined || v === null ? '' : String(v));
const filled = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '' && v !== false);

/** True when the rule holds for the data. */
export function ruleHolds(rule: ShowIf, d: Data): boolean {
  const v = d[rule.field];
  switch (rule.op) {
    case 'filled': return filled(v);
    case 'empty': return !filled(v);
    case 'eq': return text(v) === String(rule.value ?? '');
    case 'ne': return text(v) !== String(rule.value ?? '');
    case 'in': return (Array.isArray(rule.value) ? rule.value : [String(rule.value ?? '')]).some((x) => (Array.isArray(v) ? v.map(String).includes(x) : text(v) === x));
  }
}

/**
 * True when the column is hidden by its rule. A column whose controlling column is itself hidden counts as having an empty value
 * (so chains work), and a loop or a chain longer than 8 never hides anything.
 */
export function hiddenByRule(code: string, rules: Record<string, ShowIf | undefined>, d: Data, depth = 0): boolean {
  const r = rules[code];
  if (!r) return false;
  if (depth > 8) return false;
  const eff: Data = { ...d, [r.field]: hiddenByRule(r.field, rules, d, depth + 1) ? undefined : d[r.field] };
  return !ruleHolds(r, eff);
}

/** The rules of a field list, by code. */
export function rulesOf(fields: { code: string; show_if?: unknown }[]): Record<string, ShowIf | undefined> {
  const out: Record<string, ShowIf | undefined> = {};
  for (const f of fields) if (f.show_if && typeof f.show_if === 'object') out[f.code] = f.show_if as ShowIf;
  return out;
}
