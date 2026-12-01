import { Prisma } from '@prisma/client';
import type { DbService } from '../db/db.service';

/**
 * The codes of the custom fields of an entity that the caller's field rules mark `hidden` (FieldPermission, migration 006; no rule means edit).
 * Same rule as the Custom fields list and the site readers: a System Admin sees every field. The register readers drop these keys from `custom`
 * so a hidden field is never sent; read and edit stay as they were.
 */
export async function hiddenCustomCodes(db: DbService, entity: string | null | undefined): Promise<Set<string>> {
  if (!entity) return new Set();
  const admin = await db.tx.$queryRaw<{ ok: boolean | null }[]>(Prisma.sql`SELECT site_master_col_can_admin() AS ok`);
  if (admin[0]?.ok === true) return new Set();
  const rows = await db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`
    SELECT fd.code FROM field_definitions fd
    WHERE fd.entity_type::text = ${entity} AND fd.task_code IS NULL
      AND coalesce(app_resolve_field_access(app_actor(), fd.id)::text, 'edit') = 'hidden'`);
  return new Set(rows.map((r) => r.code));
}

/** `custom` without the hidden keys (the same object when nothing is hidden). */
export function withoutHidden<T>(custom: T, hidden: Set<string>): T {
  if (!hidden.size || custom === null || typeof custom !== 'object' || Array.isArray(custom)) return custom;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(custom as Record<string, unknown>)) if (!hidden.has(k)) out[k] = v;
  return out as T;
}
