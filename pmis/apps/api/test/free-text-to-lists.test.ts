import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** FINAL-S3 residue (migration 1153): the internal fiber team field is a Settings list. The other original fields are 1503 / 1089 on main. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('internal fiber team converted to a Settings list (1153)', () => {
  it('points the field at the FiberTeam catalogue as list_code', async () => {
    const r = await db.query(`SELECT register_key, code, field_type, list_catalogue FROM register_fields
      WHERE register_key = 'hlc' AND code = 'internal_fiber_team'`);
    expect(r.rows).toEqual([{ register_key: 'hlc', code: 'internal_fiber_team', field_type: 'list_code', list_catalogue: 'FiberTeam' }]);
  });
  it('keeps the list open so existing typed team names stay valid', async () => {
    const c = await db.query(`SELECT code, allow_other FROM list_catalogues WHERE code = 'FiberTeam'`);
    expect(c.rows).toEqual([{ code: 'FiberTeam', allow_other: true }]);
  });
  it('does not touch the fields main already converted (1503 lists, 1089 gate picker)', async () => {
    const f = await db.query(`SELECT register_key, code, field_type, list_catalogue FROM register_fields
      WHERE (register_key, code) IN (('lessons_learned','applied_to'),('warehouse','exit_kind')) ORDER BY 1, 2`);
    expect(f.rows).toEqual([
      { register_key: 'lessons_learned', code: 'applied_to', field_type: 'list_code', list_catalogue: 'LessonAppliedTo' },
      { register_key: 'warehouse', code: 'exit_kind', field_type: 'list_code', list_catalogue: 'WarehouseExitKind' },
    ]);
    const l = await db.query(`SELECT source_key FROM register_table_links WHERE register_key = 'deliverables' AND field_code = 'gate_code'`);
    expect(l.rows).toEqual([{ source_key: 'phase_gate' }]);
  });
});
