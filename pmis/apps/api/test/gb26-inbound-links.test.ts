import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/**
 * Migration 4214 (registers review 2026-12-05, G-B26): the four new inbound links — as_built -> contract_boq,
 * readiness_handover -> warranty_dlp/deliverables, quality -> tools_equipment — with their fields, declared
 * register_links rows (sort_orders 1440-1470) and entry-time validation in the same migration. Direct-SQL inserts,
 * the trigger-coverage pattern: a bogus or malformed id is refused at entry, a row without the link is accepted,
 * and an empty value is cleared. The accept path (an approved target passes) is not covered here — it needs a full
 * approved record through the API; the lookup is the same code as register_link_rules(), covered by
 * invoice-links.test.ts.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(771014)');
  site = await makeSite(db, 3, { prefix: 'GB26' });
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(771014)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const insertRec = (register_key: string, data: Record<string, unknown>) =>
  db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
     VALUES (gen_random_uuid(), $1, NULL, $2, 3, false, true, 'entry', 1, $3::jsonb, '{}'::jsonb, $4, now()) RETURNING id, data`,
    [register_key, site.id, JSON.stringify(data), admin.user.id],
  );

const LINKS: { register: string; field: string; target: string; sort: number }[] = [
  { register: 'as_built', field: 'boq_record_id', target: 'contract_boq', sort: 1440 },
  { register: 'readiness_handover', field: 'warranty_record_id', target: 'warranty_dlp', sort: 1450 },
  { register: 'readiness_handover', field: 'deliverable_record_id', target: 'deliverables', sort: 1460 },
  { register: 'quality', field: 'tool_record_id', target: 'tools_equipment', sort: 1470 },
];

describe('gb26 inbound links (4214)', () => {
  it('declares the four fields and link rows', async () => {
    const f = await db.query(
      `SELECT register_key, code FROM register_fields WHERE (register_key, code) IN (('as_built', 'boq_record_id'), ('readiness_handover', 'warranty_record_id'), ('readiness_handover', 'deliverable_record_id'), ('quality', 'tool_record_id'))`,
    );
    expect(f.rows).toHaveLength(4);
    const l = await db.query(
      `SELECT register_key, field_code, target_register, enforce, sort_order FROM register_links WHERE (register_key, field_code) IN (('as_built', 'boq_record_id'), ('readiness_handover', 'warranty_record_id'), ('readiness_handover', 'deliverable_record_id'), ('quality', 'tool_record_id')) ORDER BY sort_order`,
    );
    expect(l.rows.map((r) => [r.register_key, r.field_code, r.target_register, r.enforce, r.sort_order])).toEqual([
      ['as_built', 'boq_record_id', 'contract_boq', false, 1440],
      ['readiness_handover', 'warranty_record_id', 'warranty_dlp', false, 1450],
      ['readiness_handover', 'deliverable_record_id', 'deliverables', false, 1460],
      ['quality', 'tool_record_id', 'tools_equipment', false, 1470],
    ]);
  });

  it('creates the trigger', async () => {
    const t = await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'register_records'::regclass AND tgname = 'b_gb26_links'`,
    );
    expect(t.rows.map((r) => r.tgname)).toContain('b_gb26_links');
  });

  describe.each(LINKS)('$register.$field', ({ register, field }) => {
    it('rejects a bogus link id at entry', async () => {
      await expect(insertRec(register, { [field]: '11111111-1111-1111-1111-111111111111' })).rejects.toThrow(
        /validation_failed|link_not_found/,
      );
    });
    it('rejects a malformed link id at entry', async () => {
      await expect(insertRec(register, { [field]: 'not-a-uuid' })).rejects.toThrow(/validation_failed|invalid/);
    });
    it('accepts a row without the link (control)', async () => {
      const r = await insertRec(register, {});
      expect(r.rows).toHaveLength(1);
    });
    it('clears an empty link value', async () => {
      const r = await insertRec(register, { [field]: '' });
      expect(r.rows[0].data[field]).toBeUndefined();
    });
  });
});
