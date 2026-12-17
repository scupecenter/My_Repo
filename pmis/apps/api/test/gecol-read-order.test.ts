import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 4832 (FINAL-R3): the grid-power derive rules read from the linked order first, and the typed pr_no / contractor are read-only (derived). */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('gecol reads pr_no and contractor from the order (migration 4832)', () => {
  it('points the two gecol derive rules at the linked order with the same-site fallback kept', async () => {
    const r = await db.query(`SELECT r FROM settings s, jsonb_array_elements(s.value -> 'rules') r WHERE s.key = 'derive.rules' AND r ->> 'key' LIKE 'gecol_%' ORDER BY 1`);
    expect(r.rows.map((x) => ({ key: x.r.key, link_field: x.r.link_field, site_fallback: x.r.site_fallback }))).toEqual([
      { key: 'gecol_procurement_contractor', link_field: 'procurement_record_id', site_fallback: true },
      { key: 'gecol_procurement_pr_no', link_field: 'procurement_record_id', site_fallback: true },
    ]);
  });

  it('marks the typed gecol pr_no and contractor derived (read-only, never typed twice)', async () => {
    const r = await db.query(`SELECT code, derived FROM register_fields WHERE register_key = 'gecol' AND code IN ('pr_no', 'contractor') ORDER BY 1`);
    expect(r.rows).toEqual([{ code: 'contractor', derived: true }, { code: 'pr_no', derived: true }]);
  });
});
