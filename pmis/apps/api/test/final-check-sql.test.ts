import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
// @ts-expect-error plain .mjs tool without types
import { SQL, wrap, buildReport } from '../../../tools/final-check.mjs';

/**
 * FINAL-CHECK: the SQL of tools/final-check.mjs runs on the seeded test database (read only, nothing is written) and its result feeds the report builder.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const rows = async (sql: string) => (await db.query(wrap(sql))).rows[0].json_agg as Record<string, unknown>[];

describe('final-check SQL', () => {
  it('every query runs and returns the columns the report reads', async () => {
    const orphans = await rows(SQL.orphans);
    const links = await rows(SQL.links);
    const suspects = await rows(SQL.suspects);
    const unlinked = await rows(SQL.unlinked);
    expect(links.length).toBeGreaterThan(0);
    expect(Object.keys(orphans[0]!)).toEqual(expect.arrayContaining(['register_key', 'field_code', 'target_register', 'rows_with_value', 'orphan_rows']));
    expect(Object.keys(links[0]!)).toEqual(expect.arrayContaining(['enforce', 'is_active']));
    for (const s of suspects) expect(Object.keys(s)).toEqual(['register_key', 'code', 'label_en']);
    for (const u of unlinked) expect(Object.keys(u)).toEqual(['register_key']);
    const report = buildReport({ orphans, links, suspects, unlinked });
    expect(report.checks.map((c: { id: string }) => c.id)).toEqual(['orphan_links', 'text_fields_that_look_like_links', 'registers_without_links', 'on_off_consistency', 'visibility_guard']);
  });

  it('runs in a read only session: a write is refused', async () => {
    await db.query('BEGIN READ ONLY');
    await expect(db.query(`UPDATE register_links SET sort_order = sort_order`)).rejects.toThrow(/read-only/);
    await db.query('ROLLBACK');
  });
});
