import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 1142: G-9, the Stakeholder Directory register. */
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
    // Contacts merge (1141) hides the register from the list; the definition, its two levels and its fields stay
    const def = await db.query(`SELECT approval_levels, enabled FROM register_definitions WHERE register_key = 'stakeholder_directory'`);
    expect(def.rows[0].approval_levels).toBe(2);
    expect(def.rows[0].enabled).toBe(false);
    const codes = (await db.query(`SELECT code FROM register_fields WHERE register_key = 'stakeholder_directory'`)).rows.map((r) => r.code as string);
    expect(codes).toEqual(expect.arrayContaining(['org_name', 'category', 'contact_name', 'role_title']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-STAKEHOLDER-DIRECTORY' AND register_key = 'stakeholder_directory'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'stakeholder_directory' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'stakeholder_directory'`);
    expect(part.rowCount).toBe(1);
  });
});
