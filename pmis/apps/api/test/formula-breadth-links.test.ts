import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * I-6 (migration 4219, ported from #3133): the text and date breadth and the link parts, against the real functions. Everything runs in a transaction
 * that is rolled back.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
let pair: { register_key: string; link_field: string; target_register: string; source_field: string } | undefined;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  pair = (await db.query(`SELECT l.register_key, l.field_code AS link_field, l.target_register, s.code AS source_field
      FROM register_links l JOIN register_fields s ON s.register_key = l.target_register AND NOT s.derived AND s.field_type = 'text' AND s.is_active
      JOIN register_fields lf ON lf.register_key = l.register_key AND lf.code = l.field_code AND lf.is_active
     WHERE l.is_active AND l.register_key <> l.target_register ORDER BY l.sort_order, s.code LIMIT 1`)).rows[0];
});
afterAll(async () => { await db.end(); });

const val = async (node: unknown, data: Record<string, unknown> = {}, register: string | null = null) =>
  (await db.query(`SELECT reg_expr_val($1::jsonb, $2::jsonb, $3::text) AS v`, [JSON.stringify(node), JSON.stringify(data), register])).rows[0].v as unknown;
const T = (s: string) => ({ const: s });
const N = (n: number) => ({ const: n });

describe('text and date breadth', () => {
  it('upper, trim, left, right, substr, today, year, month, day', async () => {
    expect(await val({ op: 'upper', args: [T('abc')] })).toBe('ABC');
    expect(await val({ op: 'trim', args: [T('  ab c  ')] })).toBe('ab c');
    expect(await val({ op: 'left', args: [T('abcdef'), N(2)] })).toBe('ab');
    expect(await val({ op: 'right', args: [T('abcdef'), N(2)] })).toBe('ef');
    expect(await val({ op: 'substr', args: [T('abcdef'), N(2), N(3)] })).toBe('bcd');
    expect(await val({ op: 'left', args: [T('abc'), N(-1)] })).toBe('');
    expect(await val({ op: 'year', args: [{ date: '2026-12-05' }] })).toBe(2026);
    expect(await val({ op: 'month', args: [{ date: '2026-12-05' }] })).toBe(12);
    expect(await val({ op: 'day', args: [{ date: '2026-12-05' }] })).toBe(5);
    const today = (await db.query(`SELECT to_char(current_date, 'YYYY-MM-DD') AS d`)).rows[0].d as string;
    expect(await val({ op: 'today', args: [] })).toBe(today);
    expect(await val({ op: 'days_between', args: [{ date: today }, { op: 'today', args: [] }] })).toBe(0);
    // the aliases of #3133
    expect(await val({ op: 'length', args: [T('abcd')] })).toBe(4);
    expect(await val({ op: 'date_add', args: [{ date: '2026-12-30' }, N(3)] })).toBe('2027-01-02');
    expect(await val({ op: 'date_diff', args: [{ date: '2026-12-10' }, { date: '2026-12-05' }] })).toBe(5);
    expect(await val({ op: 'days_between', args: [{ date: '2026-12-10' }, { date: '2026-12-05' }] })).toBe(-5);
  });
  it('validates arity and types of the new operations', async () => {
    const reg = pair?.register_key ?? 'none';
    const type = async (node: unknown) => {
      await db.query('SAVEPOINT s');
      try { return (await db.query(`SELECT rcol_expr_type($1, $2::jsonb, '/x') AS t`, [reg, JSON.stringify(node)])).rows[0].t as string; }
      catch (e) { return `error:${(e as { message?: string }).message ?? ''}`; }
      finally { await db.query('ROLLBACK TO SAVEPOINT s'); }
    };
    await db.query('BEGIN');
    expect(await type({ op: 'upper', args: [T('a')] })).toBe('text');
    expect(await type({ op: 'left', args: [T('a'), N(1)] })).toBe('text');
    expect(await type({ op: 'substr', args: [T('a'), N(1), N(1)] })).toBe('text');
    expect(await type({ op: 'today', args: [] })).toBe('date');
    expect(await type({ op: 'year', args: [{ date: '2026-01-01' }] })).toBe('number');
    expect(await type({ op: 'length', args: [T('a')] })).toBe('number');
    expect(await type({ op: 'date_add', args: [{ date: '2026-01-01' }, N(1)] })).toBe('date');
    expect(await type({ op: 'date_diff', args: [{ date: '2026-01-01' }, { date: '2026-01-02' }] })).toBe('number');
    expect(await type({ op: 'date_diff', args: [{ date: '2026-01-01' }] })).toMatch(/^error:/);
    expect(await type({ op: 'substr', args: [T('a'), N(1)] })).toMatch(/^error:/);
    expect(await type({ op: 'left', args: [N(1), N(1)] })).toMatch(/^error:/);
    expect(await type({ op: 'today', args: [N(1)] })).toMatch(/^error:/);
    expect(await type({ op: 'year', args: [T('a')] })).toMatch(/^error:/);
    expect(await type({ link: { field: 'nope', source: 'nope' } })).toMatch(/^error:/);
    await db.query('ROLLBACK');
  });
});

describe('link parts', () => {
  it('reads the field of the linked record, types it, and names it in the loop check', async () => {
    expect(pair, 'a declared link to a register with a text field').toBeDefined();
    const p = pair!;
    await db.query('BEGIN');
    const site = await makeSite(db, REGION, { prefix: 'FBL' });
    await db.query(`SELECT set_config('app.region_ids', '*', true)`);
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { [p.source_field]: '  Cairo  ' })).rows[0] as { entity_id: string };
    const part = { link: { field: p.link_field, source: p.source_field } };
    const data = { [p.link_field]: target.entity_id };
    expect(await val({ op: 'upper', args: [{ op: 'trim', args: [part] }] }, data, p.register_key)).toBe('CAIRO');
    expect(await val(part, {}, p.register_key)).toBeNull(); // no link value
    expect(await val(part, { [p.link_field]: '00000000-0000-0000-0000-000000000000' }, p.register_key)).toBeNull(); // no such record
    expect(await val(part, data, null)).toBeNull(); // no register given
    expect((await db.query(`SELECT rcol_expr_type($1, $2::jsonb, '/x') AS t`, [p.register_key, JSON.stringify(part)])).rows[0].t).toBe('text');
    expect((await db.query(`SELECT rcol_expr_refs($1, $2::jsonb) AS r`, [p.register_key, JSON.stringify({ op: 'len', args: [part] })])).rows[0].r.sort())
      .toEqual([`${p.register_key}.${p.link_field}`, `${p.target_register}.${p.source_field}`].sort());
    await db.query('ROLLBACK');
  });
});
