import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, type Team, approveAll, createRec, patch, post, recPath, team } from './reg-helpers';
import { actor, addAssignment } from './wf-helpers';

let app: NestExpressApplication;
let db: PgClient;
let t: Team;
const key = 'site_daily_reports';
const region = 8;
const equipmentPath = (id: string) => recPath(key, id, '/equipment');
const report = { report_date: '2026-01-10', work_done: 'Foundation poured' };
const line = { equipment_name: 'Hired lift', qty: 2, hours_used: 4.5, status: 'Working', note: 'North gate' };
const match = (version: number) => ({ 'If-Match': `"${version}"` });

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (8, 'SDR_EQUIPMENT', 'Daily Report equipment test region') ON CONFLICT (id) DO NOTHING`);
  t = await team(app, db, key, key, region);
});
afterAll(async () => { await db?.end(); });

describe('GR-1 equipment', () => {
  it('saves lines in order, audits the change, and shares the parent concurrency counter', async () => {
    const r = await createRec(t, report);
    const p = equipmentPath(r.id);
    const api = t.entry.api;
    const empty = await api.call('get', p);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ version: r.version, state: 'entry', items: [] });
    expect(empty.headers.etag).toBe(`"${r.version}"`);
    expect((await api.call('put', p, { lines: [line] })).status).toBe(428);
    expect((await api.call('put', p, { lines: [line] }, { 'If-Match': '*' })).status).toBe(412);
    const saved = await api.call('put', p, { lines: [line, { ...line, equipment_name: 'Pump', hours_used: 0, status: 'Standby' }] }, match(r.version));
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(r.version + 1);
    expect(saved.headers.etag).toBe(`"${saved.body.version}"`);
    expect(saved.body.items).toMatchObject([{ ...line, line_no: 1 }, { equipment_name: 'Pump', hours_used: 0, line_no: 2 }]);
    expect((await patch(api, key, r.id, r.version, { data: { work_done: 'Old draft' } })).status).toBe(412);
    const updated = await patch(api, key, r.id, saved.body.version, { data: { work_done: 'Retaining wall poured' } });
    expect(updated.status).toBe(200);
    expect((await api.call('put', p, { lines: [] }, match(saved.body.version))).status).toBe(412);
    const log = await db.query(`SELECT before, after FROM audit_log WHERE action = 'register_record_equipment_save' AND entity_id = $1`, [r.id]);
    expect(log.rows).toMatchObject([{ before: { equipment: [], version: r.version }, after: { equipment: saved.body.items, version: saved.body.version } }]);
    const cleared = await api.call('put', p, { lines: [] }, match(updated.body.version));
    expect(cleared.status).toBe(200);
    expect(cleared.body.items).toEqual([]);
  });

  it('refuses invalid equipment, status and actors without changing the lines or version', async () => {
    const r = await createRec(t, report);
    const p = equipmentPath(r.id);
    const outsider = await actor(app, db, { grants: G(key, 'view', 'edit'), regions: [5], modules: null });
    const unassigned = await actor(app, db, { grants: G(key, 'view', 'edit'), regions: [region], modules: null });
    expect((await outsider.api.call('get', p)).status).toBe(404);
    expect((await t.review.api.call('put', p, { lines: [line] }, match(r.version))).status).toBe(403);
    expect((await unassigned.api.call('put', p, { lines: [line] }, match(r.version))).status).toBe(403);
    for (const bad of [{ ...line, status: 'Unknown' }, { ...line, equipment_name: null }, { ...line, equipment_record_id: r.entity_id }, { ...line, hours_used: 24.1 }]) {
      expect((await t.entry.api.call('put', p, { lines: [bad] }, match(r.version))).status).toBe(422);
    }
    expect((await t.entry.api.call('get', p)).body).toEqual({ version: r.version, state: 'entry', items: [] });
    expect((await t.entry.api.call('get', equipmentPath('not-a-uuid'))).status).toBe(404);
  });

  it('links approved equipment only for actors who can see it and redacts its label for others', async () => {
    const r = await createRec(t, report);
    const tools = await team(app, db, 'tools_equipment', 'tools_equipment', region);
    const item = await createRec(tools, { equipment_no: 'SDR-EXC-1', name: 'Excavator', category: 'Lifting' });
    const approved = await approveAll(tools, item.id, item.version);
    const p = equipmentPath(r.id);
    const lines = [{ equipment_record_id: approved.entity_id, qty: 1, status: 'Working' }];
    expect((await t.entry.api.call('put', p, { lines }, match(r.version))).status).toBe(422);
    await addAssignment(db, t.entry.user.id, { level: 'entry', grants: G('tools_equipment', 'view'), regions: [region], modules: null });
    const entry = await loggedIn(app, t.entry.user);
    const saved = await entry.call('put', p, { lines }, match(r.version));
    expect(saved.status).toBe(200);
    expect(saved.body.items[0].equipment_label).toBe('SDR-EXC-1 Excavator');
    const restricted = await t.review.api.call('get', p);
    expect(restricted.status).toBe(200);
    expect(restricted.body.items[0].equipment_label).toBeNull();
  });

  it('keeps approved lines untouched and copies them to an independent new version', async () => {
    const r = await createRec(t, report);
    const api = t.entry.api;
    const p = equipmentPath(r.id);
    const saved = await api.call('put', p, { lines: [line] }, match(r.version));
    expect(saved.status).toBe(200);
    const approved = await approveAll(t, r.id, saved.body.version);
    expect((await api.call('put', p, { lines: [] }, match(approved.version))).status).toBe(409);
    const next = await post(api, key, r.id, 'versions', approved.version);
    expect(next.status).toBe(201);
    const copy = await api.call('get', equipmentPath(next.body.id));
    expect(copy.body.items).toMatchObject([line]);
    expect(copy.body.items[0].id).not.toBe(saved.body.items[0].id);
    expect((await api.call('put', equipmentPath(next.body.id), { lines: [] }, match(copy.body.version))).status).toBe(200);
    expect((await api.call('get', p)).body.items).toEqual(saved.body.items);
  });

  it('allows no direct app role access and lists the reset scope', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const r = await createRec(t, report);
    expect((await admin.call('get', equipmentPath(r.id))).status).toBe(200);
    const result = await db.query(`SELECT has_table_privilege('sham_app', 'site_daily_report_equipment', 'SELECT,INSERT,UPDATE,DELETE') AS app_access,
      has_table_privilege('pmis_app', 'site_daily_report_equipment', 'SELECT,INSERT,UPDATE,DELETE') AS alias_access,
      (SELECT part FROM data_reset_plan() WHERE tbl = 'site_daily_report_equipment') AS part`);
    expect(result.rows).toEqual([{ app_access: false, alias_access: false, part: key }]);
  });
});
