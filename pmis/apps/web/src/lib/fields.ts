import { ApiError } from '@/api/client';

/** Field-level errors of a 422: `{ '/thresholds/rate_cap_per_hour': 'out_of_range' }`. */
export function fieldErrors(e: unknown): Record<string, string> {
  const list = e instanceof ApiError ? ((e.problem as { errors?: { path: string; code: string }[] }).errors ?? []) : [];
  return Object.fromEntries(list.map((x) => [x.path, x.code]));
}

/** DOM id of the error element for one field path (SKILLS-FIX-20261218-14). */
export function fieldErrorId(path: string): string {
  return `field-error${path.replace(/[^a-zA-Z0-9_]+/g, '-')}`;
}

/**
 * aria-invalid + aria-describedby for a control whose server field error is
 * rendered by FieldErr (or an alert carrying fieldErrorId(path)): the error is
 * announced with the field instead of only appearing beside it.
 */
export function fieldAria(errs: Record<string, string>, path: string, describedBy?: string): { 'aria-invalid': true | undefined; 'aria-describedby': string | undefined } {
  const ids = [describedBy, errs[path] ? fieldErrorId(path) : undefined].filter(Boolean);
  return { 'aria-invalid': errs[path] ? true : undefined, 'aria-describedby': ids.length ? ids.join(' ') : undefined };
}
