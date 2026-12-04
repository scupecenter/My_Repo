import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 4380 (gap 10): the link fill and link trigger engines ship a proposed set, all switched off.
 *  The hlc candidate is skipped by the migration's own guard: hlc.hlc_approval_date is a derived field (0042), so only the gecol row lands. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('link rule defaults', () => {
  it('ships the proposed link fills switched off', async () => {
    const r = await db.query(`SELECT register_key, link_field, source_field, target_field, is_active FROM register_link_fills
                               WHERE (register_key, link_field, target_field) IN (('hlc', 'procurement_record_id', 'hlc_approval_date'), ('gecol', 'procurement_record_id', 'actual_end'))
                               ORDER BY register_key`);
    expect(r.rows.length).toBe(1);
    for (const x of r.rows) { expect(x.register_key).toBe('gecol'); expect(x.is_active).toBe(false); }
  });

  it('ships the proposed link triggers switched off', async () => {
    const r = await db.query(`SELECT register_key, source_field, target_field, enabled FROM link_triggers
                               WHERE (register_key, field_code, target_field) IN (('hlc', 'procurement_record_id', 'hlc_approval_date'), ('gecol', 'procurement_record_id', 'actual_end'))
                               ORDER BY register_key`);
    expect(r.rows.length).toBe(1);
    for (const x of r.rows) { expect(x.register_key).toBe('gecol'); expect(x.enabled).toBe(false); }
  });

  it('a switched-off fill does nothing and no proposal exists for the shipped triggers', async () => {
    const n = await db.query(`SELECT count(*)::int AS n FROM link_trigger_proposals p JOIN link_triggers t ON t.id = p.trigger_id
                               WHERE t.register_key IN ('hlc', 'gecol') AND t.field_code = 'procurement_record_id' AND NOT t.enabled`);
    expect(n.rows[0].n).toBe(0);
  });
});
