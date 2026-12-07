import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 8852: G-9, the Stakeholder Directory register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('stakeholder_directory register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'stakeholder_directory');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['org_name', 'category', 'org_type', 'scope', 'contact_name', 'role_title', 'contact_role', 'address']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-STAKEHOLDER-DIRECTORY' AND register_key = 'stakeholder_directory'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds its matrix holders and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT c.level, count(a.*)::int AS n FROM matrix_cells c LEFT JOIN matrix_cell_assignees a ON a.cell_id = c.id WHERE c.register_key = 'stakeholder_directory' AND c.region_id IS NULL GROUP BY c.level ORDER BY c.level`);
    expect(holders.rows.map((r) => r.level)).toEqual([1, 2, 3]);
    expect(holders.rows[1].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'stakeholder_directory'`);
    expect(part.rowCount).toBe(1);
  });
});
