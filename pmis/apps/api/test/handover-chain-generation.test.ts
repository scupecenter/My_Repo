import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 999712: Handover -> As-Built -> Warranty/DLP -> Lessons
 * sequential generation over the existing Outbox. Drafts only (entry),
 * linked by entity_id, idempotent, Handover-gated, lessons mandatory. */
const REGION = 7;
const PREFIX = `hc${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
});
afterAll(async () => { await db.end(); await app.close(); });

async function insertRec(key: string, siteId: string, data: Record<string, unknown>, recordType: string | null = null) {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, 'entry', 1, 2, 0, $5, $6::jsonb) RETURNING id, entity_id`,
    [key, recordType, siteId, REGION, admin.user.id, JSON.stringify(data)]);
  return r.rows[0] as { id: string; entity_id: string };
}
const approve = (id: string) => db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [id]);
async function generated(key: string, field: string, entityId: string) {
  const r = await db.query(
    `SELECT id, entity_id, state, source, data FROM register_records
      WHERE register_key = $1 AND data ->> $2 = $3 AND state <> 'voided' ORDER BY created_at`,
    [key, field, entityId]);
  return r.rows as { id: string; entity_id: string; state: string; source: string; data: Record<string, unknown> }[];
}
async function inTx(fn: () => Promise<void>, outboxOn = false) {
  await db.query('BEGIN');
  try {
    await beginAs(db, admin.user.id);
    // Outbox intake on inside the transaction only, so the deduped
    // handover_chain events are durable rows the test can read.
    if (outboxOn) {
      await db.query(
        `UPDATE settings SET value = value || '{"enabled":true,"event_intake":true,"outbox":true,"create":true}'::jsonb
          WHERE key = 'automation.orchestration'`);
    }
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('handover chain generation (999712)', () => {
  it('generates As-Built, then Warranty/DLP, then mandatory Lessons, linked and idempotent, with Outbox events', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}A`.toUpperCase() });
      const hov = await insertRec('readiness_handover', site.id, {
        om_checklist: 'Done', om_acceptance_date: '2026-01-10', hoto_package_actual_date: '2026-01-12',
      });
      await approve(hov.id);
      const asBuilt = await generated('as_built', 'handover_record_id', hov.entity_id);
      expect(asBuilt.length).toBe(1);
      expect(asBuilt[0]!.state).toBe('entry');
      expect(asBuilt[0]!.source).toBe('automation');

      await approve(asBuilt[0]!.id);
      const warranty = await generated('warranty_dlp', 'as_built_record_id', asBuilt[0]!.entity_id);
      expect(warranty.length).toBe(1);
      expect(warranty[0]!.state).toBe('entry');
      expect(warranty[0]!.data).toMatchObject({
        warranty_kind: 'SiteDlp', start_basis: 'PAC', start_date: '2026-01-10',
        months: 12, end_date: '2027-01-10', claim_status: 'None',
      });

      await approve(warranty[0]!.id);
      const lessons = await generated('lessons_learned', 'warranty_record_id', warranty[0]!.entity_id);
      expect(lessons.length).toBe(1);
      expect(lessons[0]!.state).toBe('entry');
      expect(lessons[0]!.data.handover_record_id).toBe(hov.entity_id);
      expect(lessons[0]!.data.category).toBe('Quality');

      // A second approval event of every step opens nothing twice.
      for (const id of [hov.id, asBuilt[0]!.id, warranty[0]!.id]) {
        await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [id]);
        await approve(id);
      }
      expect((await generated('as_built', 'handover_record_id', hov.entity_id)).length).toBe(1);
      expect((await generated('warranty_dlp', 'as_built_record_id', asBuilt[0]!.entity_id)).length).toBe(1);
      expect((await generated('lessons_learned', 'warranty_record_id', warranty[0]!.entity_id)).length).toBe(1);

      const outbox = await db.query(
        `SELECT dedupe_key FROM automation_event_outbox WHERE source = 'handover_chain' ORDER BY dedupe_key`);
      expect(outbox.rows.map((r: { dedupe_key: string }) => r.dedupe_key)).toEqual([
        `handover-chain:as_built:${hov.entity_id}`,
        `handover-chain:lessons_learned:${warranty[0]!.entity_id}`,
        `handover-chain:warranty_dlp:${asBuilt[0]!.entity_id}`,
      ]);
    }, true);
  });

  it('negative: the Handover gate generates nothing without handover dates or with an open critical NCR', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}B`.toUpperCase() });
      const hov = await insertRec('readiness_handover', site.id, { om_checklist: 'Done' });
      await approve(hov.id);
      expect((await generated('as_built', 'handover_record_id', hov.entity_id)).length).toBe(0);
      const blocked = await db.query(
        `SELECT after -> 'reasons' AS reasons FROM audit_log
          WHERE action = 'handover_chain_blocked' AND entity_id = $1`, [hov.entity_id]);
      expect(blocked.rows[0].reasons).toContain('handover_dates_missing');

      const site2 = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
      await insertRec('quality', site2.id,
        { record_code: `${PREFIX}-NCR`, severity: 'Critical', ncr_status: 'Open' }, 'ncr');
      const hov2 = await insertRec('readiness_handover', site2.id, { om_acceptance_date: '2026-01-10' });
      await approve(hov2.id);
      expect((await generated('as_built', 'handover_record_id', hov2.entity_id)).length).toBe(0);
      const blocked2 = await db.query(
        `SELECT after -> 'reasons' AS reasons FROM audit_log
          WHERE action = 'handover_chain_blocked' AND entity_id = $1`, [hov2.entity_id]);
      expect(blocked2.rows[0].reasons).toContain('open_critical_ncr');
    });
  });

  it('negative/settings: mandatory lessons cannot be switched off; with mandatory off and generation off nothing opens', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}D`.toUpperCase() });
      await db.query(
        `UPDATE register_definitions
            SET rules = jsonb_set(rules, '{handover_chain,generate_lessons}', 'false'::jsonb)
          WHERE register_key = 'readiness_handover'`);
      const warranty = await insertRec('warranty_dlp', site.id, {
        warranty_kind: 'SiteDlp', start_basis: 'PAC', start_date: '2026-01-10', months: 12,
      });
      await approve(warranty.id);
      // lessons_mandatory still on: the draft is generated anyway.
      expect((await generated('lessons_learned', 'warranty_record_id', warranty.entity_id)).length).toBe(1);

      await db.query(
        `UPDATE register_definitions
            SET rules = jsonb_set(rules, '{handover_chain,lessons_mandatory}', 'false'::jsonb)
          WHERE register_key = 'readiness_handover'`);
      const warranty2 = await insertRec('warranty_dlp', site.id, {
        warranty_kind: 'Equipment', start_basis: 'PAC', start_date: '2026-01-10', months: 6,
      });
      await approve(warranty2.id);
      expect((await generated('lessons_learned', 'warranty_record_id', warranty2.entity_id)).length).toBe(0);
    });
  });
});
