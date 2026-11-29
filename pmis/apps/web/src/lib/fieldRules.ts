/** Per-column rules of a register (E8, 0971): min and max of a number, a text pattern, a unique value. The same rules the database enforces on save and upload. */
export type FieldRules = { min?: number; max?: number; pattern?: string; unique?: boolean };
export type RuleIssue = 'out_of_range' | 'pattern' | 'not_unique';

const present = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

/** The rule a value breaks in the browser (range and pattern); unique needs a lookup (see `useUniqueHints`). null when it passes or is empty. */
export function ruleIssue(rules: FieldRules | null | undefined, v: unknown): RuleIssue | null {
  if (!rules || !present(v)) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (Number.isFinite(n) && ((rules.min !== undefined && n < rules.min) || (rules.max !== undefined && n > rules.max))) return 'out_of_range';
  if (rules.pattern && typeof v === 'string') { try { if (!new RegExp(rules.pattern).test(v)) return 'pattern'; } catch { return null; } }
  return null;
}

/** The text that says the range ("5 to 10", "at least 5", "at most 10"), for the hint and the Settings list. */
export function rangeText(rules: FieldRules | null | undefined, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (!rules) return '';
  if (rules.min !== undefined && rules.max !== undefined) return t('fieldRules.range_both', { min: rules.min, max: rules.max });
  if (rules.min !== undefined) return t('fieldRules.range_min', { min: rules.min });
  if (rules.max !== undefined) return t('fieldRules.range_max', { max: rules.max });
  return '';
}
