import { z, ZodError, ZodTypeAny } from 'zod';
import { FieldError, ProblemException } from './problem';

/** The error codes of the API stay those of zod 3 (clients and tests read them); zod 4 renamed two of them. */
function errorCode(i: ZodError['issues'][number]): string {
  switch (i.code as string) {
    case 'unrecognized_keys': return 'unknown_field';
    case 'invalid_format': return 'invalid_string';
    case 'invalid_value': return ((i as unknown as { values?: unknown[] }).values?.length ?? 2) === 1 ? 'invalid_literal' : 'invalid_enum_value';
    default: return i.code;
  }
}

export function zodErrors(e: ZodError): FieldError[] {
  return e.issues.map((i) => {
    const path = '/' + i.path.map((p) => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
    const extra = i.code === 'unrecognized_keys' ? ` (${(i as unknown as { keys: string[] }).keys.join(', ')})` : '';
    return { path: path === '/' ? '/' : path, code: errorCode(i), message: i.message + extra };
  });
}

/** One email shape check for SSO hints and id-token claims (not a deliverability check). */
export const isEmailLike = (s: string): boolean => { const at = s.indexOf('@'); const dot = s.lastIndexOf('.'); return at > 0 && at === s.lastIndexOf('@') && dot > at + 1 && dot < s.length - 1 && !/\s/.test(s); };

/** Parses with a zod schema; a failure is 422 validation_failed with field-level errors[]. */
export function parse<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new ProblemException(422, 'validation_failed', { detail: 'The request is not valid.', errors: zodErrors(r.error) });
  return r.data;
}

export const uuidSchema = z.guid();

/** The shared PMO schema primitives: one reason, name, code and date shape everywhere. */
export const reasonSchema = z.string().trim().min(3).max(1000);
export const nameEnSchema = z.string().trim().min(1).max(200);
export const nameArSchema = z.string().trim().min(1).max(200).nullable().optional();
export const codeSchema = z.string().trim().min(1).max(40);
export const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const optUuidSchema = uuidSchema.nullable().optional();

/** The shared initiation role-assignment shape (INIT-03/INIT-07); callers add their own fields. */
export const roleAssignmentShape = {
  user_id: z.string().trim().min(1).max(100),
  role: z.string().trim().min(1).max(40),
  project_id: z.string().trim().min(1).max(100),
  stage_code: z.string().trim().min(1).max(80).nullable().optional(),
  work_package_id: z.string().trim().min(1).max(100).nullable().optional(),
  is_primary: z.boolean().optional(),
  deputy_user_id: z.string().trim().min(1).max(100).nullable().optional(),
};

/** A real calendar date in YYYY-MM-DD form (2026-02-31 is a 422 here, never a database error). */
export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').refine((v) => {
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}, 'Use a real calendar date (YYYY-MM-DD).');
