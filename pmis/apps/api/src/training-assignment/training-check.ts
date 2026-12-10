import { Prisma } from "@prisma/client";
import { ProblemException } from "../common/problem";

/** The one query surface the check needs (a transaction client). */
interface Q {
  $queryRaw<T = unknown>(q: Prisma.Sql): Promise<T>;
}

/**
 * G-8 (b): the same training check as the lead hand-over (migration 1147, training_gaps and the setting training.assignment) on the other ways a person becomes
 * a holder: Matrix cell assignees and role assignments (regions and sites come with the role). A read only. Nothing is added to the database.
 * Default (warn on, block off): the first answer is 409 `training_warning`, sent again with `training_ack: true` it goes on. Block on: 422 `training_missing`.
 * Both switches off, or the Settings screen never saved (version 0): no check.
 */
export async function trainingCheckUsers(tx: Q, userIds: string[], ack: boolean | undefined, path: string): Promise<void> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  // Not configured yet (version 0: nobody has saved the Settings screen): no check, so a fresh install behaves exactly as before.
  const s = (await tx.$queryRaw<{ c: { warn: boolean; block: boolean; version: number } }[]>(Prisma.sql`SELECT training_assignment_json() AS c`))[0]?.c;
  if (!s || s.version === 0 || (!s.warn && !s.block)) return;
  const rows = await tx.$queryRaw<{ id: string; g: string[] }[]>(Prisma.sql`
    SELECT u.id::text AS id, training_gaps(u.id) AS g FROM users u WHERE u.id = ANY(${ids}::uuid[]) AND u.deleted_at IS NULL`);
  const bad = rows.filter((r) => (r.g ?? []).length > 0);
  if (bad.length === 0) return;
  const types = [...new Set(bad.flatMap((r) => r.g))];
  const detail = `${bad.length} ${bad.length === 1 ? "person has" : "people have"} no valid training for: ${types.join(", ")}.`;
  const errors = bad.slice(0, 20).map((r) => ({ path, code: "training_missing", message: r.id }));
  if (s.block) throw new ProblemException(422, "training_missing", { detail, errors });
  if (!ack) throw new ProblemException(409, "training_warning", { detail: `${detail} Send it again to go on.`, errors });
}

/** Matrix: the people behind new assignees (a user, the members of a group, the holders of a role), leaving out assignees the Matrix already has. */
export async function trainingCheckMatrixCells(
  tx: Q,
  cells: { assignees: { kind: "user" | "role" | "group"; ref_id: string }[] }[] | undefined,
  ack: boolean | undefined,
): Promise<void> {
  const refs = new Map<string, { kind: string; ref_id: string }>();
  for (const c of cells ?? []) for (const a of c.assignees) refs.set(`${a.kind}:${a.ref_id}`, a);
  if (refs.size === 0) return;
  const kinds = [...refs.values()].map((r) => r.kind);
  const rids = [...refs.values()].map((r) => r.ref_id);
  const users = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH n AS (SELECT * FROM unnest(${kinds}::text[], ${rids}::uuid[]) AS t(kind, ref_id)
               WHERE NOT EXISTS (SELECT 1 FROM matrix_cell_assignees e WHERE e.kind::text = t.kind AND e.ref_id = t.ref_id))
    SELECT n.ref_id::text AS id FROM n WHERE n.kind = 'user'
    UNION SELECT gm.user_id::text FROM n JOIN group_members gm ON gm.group_id = n.ref_id WHERE n.kind = 'group'
    UNION SELECT ua.user_id::text FROM n JOIN user_role_assignments ua ON ua.role_id = n.ref_id
      WHERE n.kind = 'role' AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())`);
  await trainingCheckUsers(tx, users.map((u) => u.id), ack, "/cells");
}
