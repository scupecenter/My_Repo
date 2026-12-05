import { Prisma } from '../generated/prisma/client';
import type { Tx } from '../db/db.service';

/**
 * X3: the people a comment names: the ids sent by the client plus `@1234` employee-ID tokens in the text. Unknown or inactive IDs are dropped
 * silently, so the answer never says whether a person exists. The database then keeps only those who can read the record.
 */
/** The token a group is mentioned by: its name as lower-case letters, digits and dashes (the first 8 characters of its id when the name has none, as in an Arabic name). */
export const GROUP_SLUG_SQL = Prisma.sql`coalesce(nullif(btrim(lower(regexp_replace(g.name, '[^A-Za-z0-9]+', '-', 'g')), '-'), ''), left(g.id::text, 8))`;

export async function resolveMentions(tx: Tx, body: string, ids: string[] | undefined): Promise<string[]> {
  const codes = [...new Set([...body.matchAll(/(?:^|[\s(])@(\d{4})\b/g)].map((m) => m[1] as string))].slice(0, 20);
  const out = new Set(ids ?? []);
  if (codes.length > 0) {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id::text AS id FROM users WHERE employee_id = ANY(${codes}::text[]) AND status = 'active' AND deleted_at IS NULL AND NOT is_break_glass`);
    for (const r of rows) out.add(r.id);
  }
  // 0.15.739: `@group:<slug>` names a group the writer belongs to: its active members are mentioned (the database still keeps only those who can read the record)
  const groups = [...new Set([...body.matchAll(/(?:^|[\s(])@group:([a-z0-9-]{1,60})(?![a-z0-9-])/g)].map((m) => m[1] as string))].slice(0, 5);
  if (groups.length > 0) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT DISTINCT m.user_id::text AS id FROM groups g JOIN group_members m ON m.group_id = g.id JOIN users u ON u.id = m.user_id
      WHERE g.is_active AND NOT g.is_system_admins AND ${GROUP_SLUG_SQL} = ANY(${groups}::text[])
        AND EXISTS (SELECT 1 FROM group_members me WHERE me.group_id = g.id AND me.user_id = public.app_actor())
        AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass`);
    for (const r of rows) out.add(r.id);
  }
  return [...out].slice(0, 20);
}
