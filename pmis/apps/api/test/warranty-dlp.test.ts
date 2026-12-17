import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Migration 1137: GR-4, the Warranty / DLP Tracker register. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { warranty_kind: "SiteDlp", start_basis: "PAC", start_date: "2026-01-10", months: 12 };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'warranty_dlp', 'warranty_dlp', 5);
});
afterAll(async () => {
  await db.end();
});

describe('warranty_dlp register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'warranty_dlp');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['warranty_kind', 'serial_no', 'start_basis', 'start_date']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-WARRANTY-DLP' AND register_key = 'warranty_dlp'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds the default matrix holders (migration 4159, R-G16) and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT c.level, string_agg(r.code, ',' ORDER BY r.code COLLATE "C") AS roles FROM matrix_cells c JOIN matrix_cell_assignees a ON a.cell_id = c.id JOIN roles r ON r.id = a.ref_id WHERE c.register_key = 'warranty_dlp' AND c.region_id IS NULL AND c.task_def_id IS NULL GROUP BY c.level ORDER BY c.level`);
    expect(holders.rows).toEqual([{ level: 1, roles: 'HOTO_ENG,SITE_ENG_TE' }, { level: 3, roles: 'TE_TL' }]);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'warranty_dlp'`);
    expect(part.rowCount).toBe(1);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('warranty_dlp'))).status).toBe(403);
  });
});
