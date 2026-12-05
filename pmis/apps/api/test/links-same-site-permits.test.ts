import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 8033 (AH-71 G-B08, G-B22): same-site on five procurement links, and two outbound links on permits_hse. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('8033', () => {
  it('the SQL mirror is identical and the file is repeatable (guards on every write)', () => {
    const a = readFileSync(join(__dirname, '../../../db/sql/8033_links_same_site_permits_outbound.sql'), 'utf8');
    const b = readFileSync(join(__dirname, '../prisma/migrations/8033_links_same_site_permits_outbound/migration.sql'), 'utf8');
    expect(b).toBe(a);
    expect(a).toMatch(/ON CONFLICT \(register_key, code\) DO NOTHING/);
    expect(a).toMatch(/same_site = false AND target_register = 'procurement'/);
  });

  it('G-B08: the five procurement links of site-scoped registers are same-site', async () => {
    const r = await db.query(`SELECT register_key, field_code, same_site FROM register_links
      WHERE (register_key, field_code) IN (('dismantle','procurement_order_id'),('car_dispatcher','procurement_record_id'),('gecol','procurement_record_id'),('contract_boq','procurement_record_id'),('meetings','procurement_record_id'))`);
    expect(r.rows).toHaveLength(5);
    expect(r.rows.every((x) => x.same_site === true)).toBe(true);
  });

  it('G-B22: permits_hse declares an outbound link to procurement and to acquisition, same-site, check off', async () => {
    const r = await db.query(`SELECT field_code, target_register, same_site, enforce FROM register_links WHERE register_key = 'permits_hse' ORDER BY field_code`);
    expect(r.rows).toEqual([
      { field_code: 'acquisition_record_id', target_register: 'acquisition', same_site: true, enforce: false },
      { field_code: 'procurement_record_id', target_register: 'procurement', same_site: true, enforce: false },
    ]);
    const f = await db.query(`SELECT code FROM register_fields WHERE register_key = 'permits_hse' AND code IN ('procurement_record_id','acquisition_record_id')`);
    expect(f.rows).toHaveLength(2);
  });
});
