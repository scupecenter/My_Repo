import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { GECOL, createRec, recPath, team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migration 4274 (G11): the derived values of the cross-register derive rules (0363) are stored in register_records.data at write time, so the global
 * search, the register export and the alert rules can read them. The read overlay (derive_values) is unchanged and still agrees with the stored values.
 * The stored values follow the source: a source approval refreshes the records it feeds, a newer source replaces them, and disabling the rules clears them.
 */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'derive.rules'`)).rows[0]?.value;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770103)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770103)'); });
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'derive.rules'`, [JSON.stringify(saved)]);
  await db.end();
  await app.close();
});

describe('derived values materialized (4274)', () => {
  it('stores the derived values at write time, refreshes them on source approval, and clears them when the rule is disabled', async () => {
    const t = await team(app, db, 'gecol', 'gecol', 7);
    const g = await createRec(t, GECOL);
    const party = await partyWithContract(db, { name: 'Derive Co', type: 'cw_contractor' });
    const stored = async (id: string) =>
      (await db.query(`SELECT data FROM register_records WHERE id = $1`, [id])).rows[0].data as Record<string, any>;
    // no source yet: nothing is stored
    expect((await stored(g.id)).procurement_contractor).toBeUndefined();
    expect((await stored(g.id)).procurement_pr_no).toBeUndefined();
    // the source arrives as an entry record first: only an approved current source counts, so still nothing is stored
    const proc = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, current_level, external_party_id)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, 7, 'entry', true, '{"pr_no": "PR-G11"}'::jsonb, 1, $2) RETURNING id`,
      [t.site.id, party]);
    const procId = proc.rows[0].id as string;
    expect((await stored(g.id)).procurement_contractor).toBeUndefined();
    // the source approval refreshes the stored values of the records it feeds
    await db.query(`UPDATE register_records SET state = 'approved', approved_at = now() WHERE id = $1`, [procId]);
    expect((await stored(g.id)).procurement_contractor).toMatchObject({ name: 'Derive Co', type: 'cw_contractor' });
    expect((await stored(g.id)).procurement_pr_no).toBe('PR-G11');
    // the stored values are searchable: the search text of the record carries the contractor name
    const s = await db.query(`SELECT search_register_text(register_key, record_type, data) AS txt FROM register_records WHERE id = $1`, [g.id]);
    expect(s.rows[0].txt).toContain('derive co');
    // the read overlay still agrees with the stored values
    const read = (await t.entry.api.call('get', recPath('gecol', g.id))).body as Record<string, any>;
    expect(read.derived.procurement_contractor).toMatchObject({ name: 'Derive Co', type: 'cw_contractor' });
    expect(read.data.procurement_contractor).toMatchObject({ name: 'Derive Co', type: 'cw_contractor' });
    expect(read.data.procurement_pr_no).toBe('PR-G11');
    // a record created after the source is approved is stored with the values at insert
    const g2 = await createRec(t, { ...GECOL, pr_no: 'GP-2' });
    expect((await stored(g2.id)).procurement_contractor).toMatchObject({ name: 'Derive Co' });
    expect((await stored(g2.id)).procurement_pr_no).toBe('PR-G11');
    // a second, newer approved source of the site replaces the stored values
    const party2 = await partyWithContract(db, { name: 'Derive Two', type: 'cw_contractor' });
    const proc2 = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, current_level, external_party_id)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, 7, 'entry', true, '{"pr_no": "PR-G12"}'::jsonb, 1, $2) RETURNING id`,
      [t.site.id, party2]);
    await db.query(`UPDATE register_records SET state = 'approved', approved_at = now() WHERE id = $1`, [proc2.rows[0].id]);
    expect((await stored(g.id)).procurement_contractor).toMatchObject({ name: 'Derive Two' });
    expect((await stored(g.id)).procurement_pr_no).toBe('PR-G12');
    // disabling the rules clears the stored values (the rule save refreshes its registers)
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/derive-rules')).body as { version: number; rules: Record<string, unknown>[] };
    const off = await admin.api.call('put', '/settings/derive-rules', { reason: 'derive materialized test', rules: cur.rules.map((r) => ({ ...r, enabled: false })) }, { 'If-Match': `"${cur.version}"` });
    expect(off.status).toBe(200);
    expect((await stored(g.id)).procurement_contractor).toBeUndefined();
    expect((await stored(g.id)).procurement_pr_no).toBeUndefined();
    // the read overlay follows the rules too
    const readOff = (await t.entry.api.call('get', recPath('gecol', g.id))).body as Record<string, any>;
    expect(readOff.derived).toBeUndefined();
  });
});
