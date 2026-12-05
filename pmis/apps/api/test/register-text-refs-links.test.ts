import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 8046 (records review 1.3, REC-REGISTERS-4-8-FIELDS b): three text references become declared register links. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('8046', () => {
  it('the SQL mirror is identical and every write is guarded', () => {
    const a = readFileSync(join(__dirname, '../../../db/sql/8046_register_text_refs_to_links.sql'), 'utf8');
    const b = readFileSync(join(__dirname, '../prisma/migrations/8046_register_text_refs_to_links/migration.sql'), 'utf8');
    expect(b).toBe(a);
    expect(a).toMatch(/ON CONFLICT \(register_key, code\) DO NOTHING/);
    expect(a).toMatch(/ON CONFLICT \(register_key, field_code\) DO NOTHING/);
  });

  it('incident to issue, dismantle to warehouse, acquisition landlord to contractors company: optional fields with a declared link, check off', async () => {
    const f = await db.query(`SELECT register_key, code, field_type, required FROM register_fields
      WHERE (register_key, code) IN (('incidents','corrective_issue_id'),('dismantle','warehouse_record_id'),('acquisition','landlord_company_id')) ORDER BY register_key`);
    expect(f.rows).toEqual([
      { register_key: 'acquisition', code: 'landlord_company_id', field_type: 'text', required: false },
      { register_key: 'dismantle', code: 'warehouse_record_id', field_type: 'text', required: false },
      { register_key: 'incidents', code: 'corrective_issue_id', field_type: 'text', required: false },
    ]);
    const l = await db.query(`SELECT register_key, field_code, target_register, target_record_type, same_site, enforce FROM register_links
      WHERE (register_key, field_code) IN (('incidents','corrective_issue_id'),('dismantle','warehouse_record_id'),('acquisition','landlord_company_id')) ORDER BY register_key`);
    expect(l.rows).toEqual([
      { register_key: 'acquisition', field_code: 'landlord_company_id', target_register: 'contractors', target_record_type: 'company', same_site: false, enforce: false },
      { register_key: 'dismantle', field_code: 'warehouse_record_id', target_register: 'warehouse', target_record_type: null, same_site: true, enforce: false },
      { register_key: 'incidents', field_code: 'corrective_issue_id', target_register: 'issues', target_record_type: null, same_site: true, enforce: false },
    ]);
  });
});
