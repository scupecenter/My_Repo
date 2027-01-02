import { Prisma } from '../generated/prisma/client';
import type { Tx } from '../db/db.service';

/** The one user reference shape every screen shows for a person (id, name, employee id). */
export interface UserRefDto {
  id: string;
  display_name: string;
  employee_id: string | null;
}

export interface UserLite {
  id: string;
  display_name: string;
  employee_id: string | null;
  status: string;
  deleted_at: Date | null;
}

export async function usersByIds(tx: Tx, ids: string[]): Promise<Map<string, UserLite>> {
  const map = new Map<string, UserLite>();
  if (ids.length === 0) return map;
  const rows = await tx.$queryRaw<UserLite[]>(Prisma.sql`
    SELECT id::text AS id, display_name, employee_id, status::text AS status, deleted_at FROM users WHERE id = ANY(${ids}::uuid[])`);
  for (const r of rows) map.set(r.id, r);
  return map;
}

export async function userRefs(tx: Tx, ids: string[]): Promise<Map<string, UserRefDto>> {
  const m = await usersByIds(tx, ids);
  const out = new Map<string, UserRefDto>();
  for (const [id, u] of m) out.set(id, { id, display_name: u.display_name, employee_id: u.employee_id?.trim() ?? null });
  return out;
}
