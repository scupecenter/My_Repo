import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 13a (migration 4113): quality.linked_record becomes typed links per source register. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 13a: quality typed source links', () => {
  it('seeds the four typed link fields with declared links, off by default', async () => {
    const links = await q<{ field_code: string; target_register: string; enforce: boolean; same_site: boolean }>(
      db,
      `SELECT field_code, target_register, enforce, same_site FROM register_links WHERE register_key = 'quality' AND field_code IN ('warehouse_record_id', 'as_built_record_id', 'incident_record_id', 'issue_record_id') ORDER BY field_code`,
    );
    expect(links).toEqual([
      { field_code: 'as_built_record_id', target_register: 'as_built', enforce: false, same_site: true },
      { field_code: 'incident_record_id', target_register: 'incidents', enforce: false, same_site: true },
      { field_code: 'issue_record_id', target_register: 'issues', enforce: false, same_site: true },
      { field_code: 'warehouse_record_id', target_register: 'warehouse', enforce: false, same_site: true },
    ]);
  });

  it('hides the generic linked_record slot without deleting it', async () => {
    const rows = await q<{ code: string; is_active: boolean }>(
      db,
      `SELECT code, is_active FROM register_fields WHERE register_key = 'quality' AND code = 'linked_record'`,
    );
    expect(rows).toEqual([{ code: 'linked_record', is_active: false }]);
  });
});
