/**
 * FT2-10 (migration 8610): the conditions a form designer puts on a register field (`show_when`, `required_when`). The same rule runs in the web form
 * (`apps/web/src/lib/formRules.ts`, kept identical) and here, at submit, so a client that skips the form is held to it too.
 */
export type FormCond = { field: string; op: 'eq' | 'ne' | 'in' | 'filled' | 'empty'; value?: unknown };
export interface FormRuleField { code: string; label_en?: string; required: boolean; derived: boolean; show_when: FormCond[] | null; required_when: FormCond[] | null }
export interface FormRuleIssue { path: string; code: string; message: string }

export const isFilled = (v: unknown): boolean => !(v === undefined || v === null || v === '' || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0));
const norm = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v ?? '').trim().toLowerCase());
const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) ? a.some((x) => norm(x) === norm(b)) : norm(a) === norm(b));

export function holds(c: FormCond, data: Record<string, unknown>): boolean {
  const v = data[c.field];
  switch (c.op) {
    case 'filled': return isFilled(v);
    case 'empty': return !isFilled(v);
    case 'eq': return isFilled(v) && same(v, c.value);
    case 'ne': return !same(v, c.value);
    case 'in': return isFilled(v) && Array.isArray(c.value) && c.value.some((x) => same(v, x));
    default: return false;
  }
}
export const matches = (conds: FormCond[] | null | undefined, data: Record<string, unknown>): boolean => !conds || conds.length === 0 || conds.every((c) => holds(c, data));

/** The columns a record must fill to be submitted because of `required_when`: shown, not required already, and the conditions hold. */
export function formRuleIssues(fields: FormRuleField[], data: Record<string, unknown>): FormRuleIssue[] {
  const out: FormRuleIssue[] = [];
  for (const f of fields) {
    if (f.derived || f.required || !f.required_when?.length) continue;
    if (!matches(f.show_when, data) || !matches(f.required_when, data)) continue;
    if (!isFilled(data[f.code])) out.push({ path: `/data/${f.code}`, code: 'required', message: `${f.label_en ?? f.code} is required here (the form of this register asks for it).` });
  }
  return out;
}
