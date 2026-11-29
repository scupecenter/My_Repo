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

/** 0970: the required-if rule of a column: it is required while the rule holds and the column is not hidden by its own show-if rule. */
export function requiredByRule(code: string, fields: { code: string; show_if?: unknown; required_if?: unknown }[], d: Data): boolean {
  const f = fields.find((x) => x.code === code);
  const r = f?.required_if as ShowIf | undefined;
  if (!r || typeof r !== 'object') return false;
  if (hiddenByRule(code, rulesOf(fields), d)) return false;
  return ruleHolds(r, d);
}

/**
 * 0970: the default-from rules of a column, by code. Applied by the form when the other column changes and the column is still empty and
 * has not been typed in by the person (the database applies the same rule when a record is created, so an upload gets it too).
 */
export function defaultFromOf(fields: { code: string; default_from?: unknown }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) { const r = f.default_from as { field?: string } | null | undefined; if (r && typeof r === 'object' && r.field) out[f.code] = r.field; }
  return out;
}

/** The values to add to the data after `changed` was set: each empty column that takes its default from `changed` and is not in `touched`. */
export function defaultsAfter(changed: string, rules: Record<string, string>, d: Data, touched: ReadonlySet<string>): Data {
  const out: Data = {};
  const v = d[changed];
  if (!filled(v)) return out;
  for (const [code, from] of Object.entries(rules)) if (from === changed && !touched.has(code) && !filled(d[code])) out[code] = v;
  return out;
}
