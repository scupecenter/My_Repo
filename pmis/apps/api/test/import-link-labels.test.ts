import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1102: imp_link_resolve, the link columns of the data upload given by label. Records are written and rolled back inside one transaction. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

type Res = { data: Record<string, string>; errors: { field: string; code: string }[] };
const run = async (data: Record<string, string>, seed: { data: Record<string, string>; state?: string }[]): Promise<{ r: Res; ids: string[] }> => {
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('app.region_ids', '*', true)");
    await db.query('SET LOCAL session_replication_role = replica');
    const ids: string[] = [];
    for (const s of seed) {
      const e = (await db.query('SELECT gen_random_uuid()::text AS u')).rows[0].u as string;
      await db.query("INSERT INTO register_records (entity_id, register_key, is_global, levels_required, version_no, state, is_current, data) VALUES ($1, 'procurement', true, 2, 1, $2, true, $3::jsonb)", [e, s.state ?? 'approved', JSON.stringify(s.data)]);
      ids.push(e);
    }
    const r = (await db.query('SELECT imp_link_resolve($1, $2::jsonb) AS r', ['hlc', JSON.stringify(data)])).rows[0].r as Res;
    return { r, ids };
  } finally { await db.query('ROLLBACK'); }
};

describe('imp_link_resolve (1102)', () => {
  it('a label of one record becomes its id (case and spaces ignored), an id and a blank stay', async () => {
    const a = await run({ procurement_record_id: '  po-7001 ' }, [{ data: { po_wo_no: 'PO-7001', pr_no: 'PR-1' } }, { data: { po_wo_no: 'PO-7002' } }]);
    expect(a.r.errors).toEqual([]);
    expect(a.r.data.procurement_record_id).toBe(a.ids[0]);
    const b = await run({ procurement_record_id: 'PR-1' }, [{ data: { po_wo_no: 'PO-7001', pr_no: 'PR-1' } }]);
    expect(b.r.data.procurement_record_id).toBe(b.ids[0]);
    const id = '11111111-1111-4111-8111-111111111111';
    expect((await run({ procurement_record_id: id }, [])).r).toEqual({ data: { procurement_record_id: id }, errors: [] });
    expect((await run({ procurement_record_id: '' }, [])).r.errors).toEqual([]);
  });
  it('no match and several matches are cell errors, and the cell is dropped, never guessed', async () => {
    const none = await run({ procurement_record_id: 'PO-NOPE' }, [{ data: { po_wo_no: 'PO-1' } }]);
    expect(none.r.errors).toMatchObject([{ field: 'procurement_record_id', code: 'link_not_found' }]);
    expect(none.r.data.procurement_record_id).toBeUndefined();
    const two = await run({ procurement_record_id: 'PO-1' }, [{ data: { po_wo_no: 'PO-1' } }, { data: { po_wo_no: 'PO-1' } }]);
    expect(two.r.errors).toMatchObject([{ code: 'link_ambiguous' }]);
    const draft = await run({ procurement_record_id: 'PO-9' }, [{ data: { po_wo_no: 'PO-9' }, state: 'entry' }]);
    expect(draft.r.errors).toMatchObject([{ code: 'link_not_found' }]);
  });
});
