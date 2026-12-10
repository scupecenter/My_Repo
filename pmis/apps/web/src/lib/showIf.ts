/**
 * The show-if rule of a register column (UX-4), evaluated by the record form. DISPLAY ONLY: it hides a field in the form and nothing else. The server never reads
 * the rule, so rights, validation, saving and export are as before, a hidden field is not protected, and no value is cleared or left out of a save.
 * A rule has up to three parts and every part present must hold: `when` (values of other columns of the record), `states` (the record state) and `roles` (the viewer's roles).
 */
export type ShowIfOp = 'eq' | 'ne' | 'in' | 'filled' | 'empty';
export type ShowIfCondition = { field: string; op: ShowIfOp; value?: unknown };
export type ShowIfRule = { when?: ShowIfCondition[]; states?: string[]; roles?: string[] };
export type ShowIfContext = { data: Record<string, unknown>; state: string; roles: readonly string[] };

export const SHOW_IF_STATES = ['new', 'entry', 'in_review', 'in_approval', 'approved', 'voided'] as const;
export const SHOW_IF_OPS: readonly ShowIfOp[] = ['eq', 'ne', 'in', 'filled', 'empty'];

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const has = (v: unknown, x: unknown) => (Array.isArray(v) ? v.some((y) => String(y) === String(x)) : String(v ?? '') === String(x));

function conditionHolds(c: ShowIfCondition, data: Record<string, unknown>): boolean {
  const v = data[c.field];
  switch (c.op) {
    case 'filled': return !isEmpty(v);
    case 'empty': return isEmpty(v);
    case 'eq': return !isEmpty(v) && has(v, c.value);
    case 'ne': return !has(v, c.value);
    case 'in': return Array.isArray(c.value) && c.value.some((x) => has(v, x));
    default: return true;
  }
}

/** True when the field shows. A required field always shows (the form must not hide a field it will not accept empty). */
export function showIfHolds(rule: ShowIfRule | null | undefined, ctx: ShowIfContext, required = false): boolean {
  if (!rule || required) return true;
  if (rule.when && !rule.when.every((c) => conditionHolds(c, ctx.data))) return false;
  if (rule.states && !rule.states.includes(ctx.state)) return false;
  if (rule.roles && !rule.roles.some((r) => ctx.roles.includes(r))) return false;
  return true;
}

/** One line for the settings table. */
export function showIfSummary(rule: ShowIfRule | null | undefined, labelOf: (code: string) => string): string {
  if (!rule) return '';
  const parts: string[] = [];
  for (const c of rule.when ?? []) parts.push(`${labelOf(c.field)} ${c.op}${c.value === undefined ? '' : ' ' + (Array.isArray(c.value) ? c.value.join('|') : String(c.value))}`);
  if (rule.states) parts.push(rule.states.join('|'));
  if (rule.roles) parts.push(rule.roles.join('|'));
  return parts.join(' · ');
}
