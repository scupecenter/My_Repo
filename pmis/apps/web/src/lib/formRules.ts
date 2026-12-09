import type { FormCondition } from '@/api/types';

/**
 * FT2-10 (migration 8610): the conditions a form designer puts on a register field. Same rule as the API (`apps/api/src/registers/form-rules.ts`):
 * a hidden field is not asked for and not sent, and a column that is "required when" the conditions hold needs a value to submit.
 */
type Data = Record<string, unknown>;
export const isFilled = (v: unknown): boolean => !(v === undefined || v === null || v === '' || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0));
const norm = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v ?? '').trim().toLowerCase());
const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) ? a.some((x) => norm(x) === norm(b)) : norm(a) === norm(b));

export function holds(c: FormCondition, data: Data): boolean {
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
/** No conditions = always true. */
export const matches = (conds: FormCondition[] | null | undefined, data: Data): boolean => !conds || conds.length === 0 || conds.every((c) => holds(c, data));
export const OPS: FormCondition['op'][] = ['eq', 'ne', 'in', 'filled', 'empty'];
export const takesValue = (op: FormCondition['op']): boolean => op === 'eq' || op === 'ne' || op === 'in';
