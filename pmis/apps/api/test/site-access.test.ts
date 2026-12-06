import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 8101: the Site Access Register register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('site_access register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'site_access');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(["permit_no", "holder_name", "holder_type", "permit_status"]));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-SITE-ACCESS' AND register_key = 'site_access'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'site_access' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'site_access'`);
    expect(part.rowCount).toBe(1);
  });
  it('lock-code doors are settings-gated off by default and refuse plaintext format', async () => {
    const setting = await db.query(`SELECT value FROM settings WHERE key = 'site_access.lock_codes'`);
    expect(setting.rows[0].value).toMatchObject({ enabled: false });
    const doors = await db.query(
      `SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('site_access_lock_code_set', 'site_access_lock_code_get', 'site_access_lock_codes_json', 'admin_set_site_access_lock_codes')`);
    expect(doors.rows[0].n).toBe(4);
    const appExec = await db.query(
      `SELECT has_function_privilege('pmis_app', 'site_access_lock_code_set(uuid,text,integer,text)', 'EXECUTE') AS door,
              has_table_privilege('pmis_app', 'site_access_secrets', 'SELECT') AS tbl`);
    expect(appExec.rows[0]).toEqual({ door: true, tbl: false });
  });
  it('keeps lock-code ciphertext closed by RLS and out of register fields', async () => {
    const rls = await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'site_access_secrets'`);
    expect(rls.rows[0].relrowsecurity).toBe(true);
    const plain = await db.query(`SELECT 1 FROM register_fields WHERE register_key = 'site_access' AND code LIKE '%lock_code%' AND code <> 'lock_code_ref'`);
    expect(plain.rowCount).toBe(0);
  });
});
