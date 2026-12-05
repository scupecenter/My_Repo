import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** FINAL-S3 (migration 1153): four free text fields are now Settings lists, with the three catalogues and the quarantine exit values the stock postings read. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('free text fields converted to Settings lists (1153)', () => {
  it('points the four fields at their list catalogues', async () => {
    const r = await db.query(`SELECT register_key, code, field_type, list_catalogue FROM register_fields
      WHERE (register_key, code) IN (('warehouse','exit_kind'),('hlc','internal_fiber_team'),('lessons_learned','applied_to'),('deliverables','gate_code')) ORDER BY register_key`);
    expect(r.rows.map((x) => `${x.register_key}.${x.code}:${x.field_type}:${x.list_catalogue}`)).toEqual([
      'deliverables.gate_code:list:DeliverableGate', 'hlc.internal_fiber_team:list:FiberTeam', 'lessons_learned.applied_to:list:LessonAppliedTo', 'warehouse.exit_kind:list:QuarantineExitKind']);
  });
  it('keeps the quarantine exit a closed set of the three values the stock postings accept, and the other lists open', async () => {
    const c = await db.query(`SELECT code, allow_other FROM list_catalogues WHERE code IN ('QuarantineExitKind','FiberTeam','LessonAppliedTo','DeliverableGate') ORDER BY code`);
    expect(Object.fromEntries(c.rows.map((x) => [x.code, x.allow_other]))).toEqual({ DeliverableGate: true, FiberTeam: true, LessonAppliedTo: true, QuarantineExitKind: false });
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'QuarantineExitKind' ORDER BY sort_order`);
    expect(v.rows.map((x) => x.code)).toEqual(['repaired', 'written_off', 'returned_to_supplier']);
  });
});
