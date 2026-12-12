import { Prisma } from "../generated/prisma/client";
import { checkIfMatch, parseIfMatch } from "./etag";
import { DbService } from "../db/db.service";

/**
 * Contract 0.15.10463 (migration 10463, C4-7): optimistic locking (version/ETag) generalised to every writer.
 *
 * The rule every writer follows: a PATCH/PUT sends the ETag it last read in If-Match. Missing is 428, stale is 412 with the
 * current version, and the version moves on every write (the row_version_bump trigger), so a stale write can never land silently.
 * The governance lock freezes a record; this stops two writers of an UNLOCKED record from silently overwriting each other.
 */
export const VERSIONED_TABLES = ["sites", "external_parties", "task_instances", "snags", "document_slots", "register_records", "warehouse_items", "wh_movements", "daily_plans", "daily_plan_rows"] as const;
export type VersionedTable = (typeof VERSIONED_TABLES)[number];

/** The ETag of one record (the value the reader sends back in If-Match). */
export async function fetchVersion(db: DbService, table: VersionedTable, id: string): Promise<number> {
  const rows = await db.tx.$queryRaw<{ r: number }[]>(Prisma.sql`SELECT row_version_etag(${table}::text, ${id}::uuid) AS r`);
  return rows[0]!.r;
}

/** Require the If-Match header against the current version: 428 when missing, 412 when stale. Returns the current version. */
export async function requireRowVersion(db: DbService, table: VersionedTable, id: string, ifMatch: string | undefined): Promise<number> {
  const wanted = parseIfMatch(ifMatch);
  const rows = await db.tx.$queryRaw<{ r: number }[]>(Prisma.sql`SELECT row_version_check(${table}::text, ${id}::uuid, ${wanted}::integer) AS r`);
  return rows[0]!.r;
}

/** Check an already-fetched version against the If-Match header (for writers that read the row first). */
export function checkVersion(ifMatch: string | undefined, current: number): void {
  checkIfMatch(ifMatch, current);
}

/** Audit a conflicting write (412) with the actor. Call it where the 412 is caught, never on a read. */
export async function auditVersionConflict(db: DbService, table: VersionedTable, id: string, wanted: number | null, current: number): Promise<void> {
  try {
    await db.tx.$executeRaw`SELECT log_audit_write('version_conflict', ${table}::text, ${id}::text, ${JSON.stringify({ wanted })}::jsonb, ${JSON.stringify({ current })}::jsonb, 'A write was refused: the record changed since it was read.')`;
  } catch {
    // The audit must never mask the conflict itself.
  }
}

