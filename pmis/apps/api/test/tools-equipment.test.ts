import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, patch, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.457 (migration 0597): the Tools & Equipment register (C4). */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { equipment_no: 'EQ-001', name: 'Total station', category: 'TestInstrument', next_due_date: '2027-03-01' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'tools_equipment', 'tools_equipment', 5);
});
afterAll(async () => {
  await db.end();
});

describe('tools and equipment register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; site_scoped: boolean; fields: { code: string }[] }[]).find((r) => r.register_key === 'tools_equipment');
    expect(def?.approval_levels).toBe(2);
    expect(def?.site_scoped).toBe(true);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['equipment_no', 'name', 'category', 'custodian', 'due_kind', 'next_due_date']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-TOOLS-EQUIPMENT' AND register_key = 'tools_equipment'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('feeds the expiry radar and seeds no matrix holder', async () => {
    const radar = await db.query(`SELECT value->'registers'->'tools_equipment'->>'field' AS f FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0]?.f).toBe('next_due_date');
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'tools_equipment' AND region_id IS NULL`);
    // 4148: the default global L1 and L3 cells exist (no assignee is named by the migration); the owner names holders in Settings
    expect(holders.rows[0].n).toBe(2);
  });

  it('carries the generator fields and list values (FT2-11)', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    const def = (res.body.items as { register_key: string; fields: { code: string }[] }[]).find((r) => r.register_key === 'tools_equipment');
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['gen_kva', 'gen_fuel', 'gen_run_hours', 'gen_fuel_pct', 'gen_service_interval', 'gen_last_service_hours', 'gen_next_service_date']));
    const vals = await db.query(`SELECT catalogue_code || '.' || code AS k FROM list_values WHERE (catalogue_code = 'EquipmentCategory' AND code = 'Generator') OR (catalogue_code = 'EquipmentDueKind' AND code = 'Service') OR catalogue_code = 'GeneratorFuel'`);
    expect(vals.rowCount).toBe(6);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('tools_equipment'))).status).toBe(403);
  });

  // WH-5: the calls a queued check-out / check-in makes (Field mode equipment outbox)
  it('custody change of an approved item: new version, edit, submit; a check-in clears the custodian', async () => {
    const rec = await createRec(t, { ...OK, equipment_no: 'EQ-CUST' });
    const done = await approveAll(t, rec.id, rec.version);
    expect(done.state).toBe('approved');
    // an approved record cannot be edited in place
    expect((await t.entry.api.call('patch', recPath(t.key, rec.id), { data: { equipment_status: 'InUse' } }, { 'If-Match': `"${done.version}"` })).status).toBe(409);
    const nv = await t.entry.api.call('post', `${recPath(t.key, rec.id)}/versions`, undefined, { 'If-Match': `"${done.version}"` });
    expect(nv.status, JSON.stringify(nv.body)).toBe(201);
    expect(nv.body.state).toBe('entry');
    const out = await t.entry.api.call('patch', recPath(t.key, nv.body.id), { data: { equipment_status: 'InUse', custodian: t.entry.user.id, custody_date: '2026-12-01' } }, { 'If-Match': `"${nv.body.version}"` });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.data).toMatchObject({ equipment_status: 'InUse', custodian: t.entry.user.id });
    const sub = await t.entry.api.call('post', `${recPath(t.key, nv.body.id)}/submit`, {}, { 'If-Match': `"${out.body.version}"` });
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.state).toBe('in_approval'); // 2 levels (L1 entry, L2 approver): a submit goes straight to the approver
    const versions = await t.entry.api.call('get', `${recPath(t.key, rec.id)}/versions`);
    expect(versions.body.items[0].id).toBe(nv.body.id);
    // check-in: custodian null clears the key
    const held = await createRec(t, { ...OK, equipment_no: 'EQ-IN', custodian: t.entry.user.id, equipment_status: 'InUse' });
    const back = await patch(t.entry.api, t.key, held.id, held.version, { data: { equipment_status: 'InStore', custodian: null } });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.data.custodian).toBeUndefined();
    expect(back.body.data.equipment_status).toBe('InStore');
  });
});
