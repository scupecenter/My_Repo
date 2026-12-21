import type { Client as PgClient } from 'pg';

/**
 * U-18 (migration 3991): the typed projection tables (procurement_records, gecol_records, hlc_records, permit_records, ...) are retired. The calculation
 * layer, the Master view and the reports read the approved register records, so a suite that needs "an approved row" writes the register record itself
 * (the keys of `data` are the old column names; null and undefined values are left out, as a blank field is not stored).
 */
export async function regRow(
  db: PgClient, key: string, site: string | null, region: number | null, data: Record<string, unknown>,
  o: { type?: string | null; state?: string } = {},
): Promise<{ id: string; entity_id: string }> {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined));
  // the order's party is the external_party_id column of the register record (the typed party_id column the readers still call party_id)
  const party = (clean.party_id as string | undefined) ?? null;
  delete clean.party_id;
  const state = o.state ?? 'approved';
  const r = await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level, external_party_id)
     VALUES (gen_random_uuid(), 1, $1, $2, $3, $4, $5, true, $6::jsonb, CASE WHEN $5 = 'approved' THEN now() END, 3, $7) RETURNING id, entity_id`,
    [key, o.type ?? null, site, region, state, JSON.stringify(clean), party]);
  return r.rows[0] as { id: string; entity_id: string };
}

/** Merges `patch` into the data of the register records of the site (all of them, or those whose data holds `match`). */
export async function regPatch(db: PgClient, key: string, site: string, patch: Record<string, unknown>, match: Record<string, unknown> = {}): Promise<void> {
  await db.query(
    `UPDATE register_records SET data = data || $3::jsonb WHERE register_key = $1 AND site_id = $2 AND data @> $4::jsonb`,
    [key, site, JSON.stringify(patch), JSON.stringify(match)]);
}
