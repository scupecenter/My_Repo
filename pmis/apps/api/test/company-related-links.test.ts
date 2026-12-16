import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/** G-B15 (records review 2026-12-05): the company anchor of GET /entities/company/{id}/related matches register rows that name the
 * company in the record column (external_party_id) or through a declared register_links row whose target record belongs to the company -
 * not only external_team / supplier_party_id fields. The predicate below is the one EntityRelatedService.read() runs. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const found = async (partyId: string) =>
  (
    await db.query(
      `SELECT r.entity_id::text AS id FROM register_records r WHERE r.is_current AND r.register_key = 'deliverables' AND (
         r.external_party_id = $1::uuid
         OR EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = r.register_key AND (f.field_type = 'external_team' OR f.code = 'supplier_party_id') AND r.data ->> f.code = $1::text)
         OR EXISTS (SELECT 1 FROM register_links l JOIN register_records cr ON cr.register_key = l.target_register AND cr.is_current AND cr.entity_id::text = r.data ->> l.field_code
              WHERE l.register_key = r.register_key AND l.is_active AND coalesce(r.data ->> l.field_code, '') <> '' AND cr.external_party_id = $1::uuid))`,
      [partyId],
    )
  ).rows.map((r) => r.id);

describe('company anchor: declared contractor links (G-B15)', () => {
  it('finds a deliverables row linked to a contractors record of the company', async () => {
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`GB15 ${Date.now()}`])).rows[0];
    const ctr = (
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, region_id, is_global, is_current, state, levels_required, data, custom, external_party_id, created_by, level_opened_at)
         VALUES (gen_random_uuid(), 'contractors', 'company', NULL, true, true, 'approved', 1, '{}'::jsonb, '{}'::jsonb, $1, $2, now()) RETURNING entity_id`,
        [party.id, admin.user.id],
      )
    ).rows[0];
    const del = (
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
         VALUES (gen_random_uuid(), 'deliverables', 'deliverable', NULL, true, true, 'entry', 1, jsonb_build_object('contractor_id', $1::text), '{}'::jsonb, $2, now()) RETURNING entity_id`,
        [ctr.entity_id, admin.user.id],
      )
    ).rows[0];
    expect(await found(party.id)).toContain(del.entity_id);
    // a company that owns nothing is not matched
    const other = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`GB15 other ${Date.now()}`])).rows[0];
    expect(await found(other.id)).not.toContain(del.entity_id);
  });
});
