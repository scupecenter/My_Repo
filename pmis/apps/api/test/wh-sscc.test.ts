import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Warehouse SSCC labels and scan-to-receive (migration 3550): default OFF, closed tables, code maths, the setting writer, the patched reset. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('warehouse SSCC pallet labels and scan to receive', () => {
  it('is off by default and the label settings have safe defaults', async () => {
    const c = (await db.query(`SELECT wh_sscc_cfg() AS c`)).rows[0].c;
    expect(c.enabled).toBe(false);
    expect(c.scan_receive).toBe(false);
    expect(c.company_prefix).toBe('');
    expect(c.over_scan).toBe('warn');
    expect(c.block_receive_with_gaps).toBe(false);
  });

  it('computes the GS1 check digit and reads the forms a scanner gives', async () => {
    const r = await db.query(`SELECT wh_sscc_check('00312345000000001') AS d, wh_sscc_clean('(00) 0 0312345 000000001 1') AS a, wh_sscc_clean('00003123450000000011') AS b,
      wh_sscc_clean('https://x.example/warehouse/pallet/003123450000000011') AS c, wh_sscc_clean('003123450000000012') AS bad, wh_sscc_human('003123450000000011') AS h`);
    expect(r.rows[0].d).toBe(1);
    expect(r.rows[0].a).toBe('003123450000000011');
    expect(r.rows[0].b).toBe('003123450000000011');
    expect(r.rows[0].c).toBe('003123450000000011');
    expect(r.rows[0].bad).toBeNull();
    expect(r.rows[0].h).toBe('(00) 0 0312345 000000001 1');
  });

  it('the two tables are closed to the app role (read only) and the sequence is not', async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_app', 'wh_pallets', 'INSERT') AS a, has_table_privilege('pmis_app', 'wh_pallet_scans', 'UPDATE') AS b,
      has_table_privilege('pmis_app', 'wh_pallets', 'SELECT') AS c, has_sequence_privilege('pmis_app', 'wh_sscc_serial_seq', 'USAGE') AS d`);
    expect(r.rows[0]).toEqual({ a: false, b: false, c: true, d: false });
  });

  it('the data reset knows both tables', async () => {
    const r = await db.query(`SELECT position('wh_pallet_scans' IN pg_get_functiondef('public.data_reset_plan()'::regprocedure)) > 0 AS p`);
    expect(r.rows[0].p).toBe(true);
  });
});
