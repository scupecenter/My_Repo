import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** FINAL-R4 / migration 1141 (contract 0.15.1095): the duplicate contacts registers are merged into site_contacts. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('contacts merge (FINAL-R4)', () => {
  it('hides the stakeholder directory, keeps its rows, and points the permit and issue Stakeholder fields at Site Contacts', async () => {
    const def = await db.query(`SELECT enabled, is_active FROM register_definitions WHERE register_key = 'stakeholder_directory'`);
    expect(def.rows[0].enabled).toBe(false);
    // hidden, never deleted: the register list no longer serves it, but the row and its fields stay
    const admin = await plainAdmin(app, db);
    const list = await admin.api.call('get', '/registers');
    const keys = (list.body.items as { register_key: string }[]).map((i) => i.register_key);
    expect(keys).toContain('site_contacts');
    expect(keys).not.toContain('stakeholder_directory');
    const fields = await db.query(`SELECT count(*)::int AS n FROM register_fields WHERE register_key = 'stakeholder_directory'`);
    expect(fields.rows[0].n).toBeGreaterThan(0);
    const links = await db.query(`SELECT register_key, target_register, same_site FROM register_links WHERE field_code = 'stakeholder_id' ORDER BY register_key`);
    expect(links.rows).toEqual([
      { register_key: 'issues', target_register: 'site_contacts', same_site: false },
      { register_key: 'permits_hse', target_register: 'site_contacts', same_site: false },
      { register_key: 'site_leases', target_register: 'site_contacts', same_site: false },
    ]);
  });
});
