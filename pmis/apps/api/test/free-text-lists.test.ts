import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { createRec, team } from './reg-helpers';

/** Migration 1503 (FINAL-S3): lessons applied_to, warehouse exit_reason and exit_kind are Settings lists. Old text still saves (open list, warning). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('free text to Settings lists', () => {
  it('switches the three fields to their list and seeds the values; all three stay open so a record keeps the wording a document writes', async () => {
    const f = await db.query(`SELECT register_key, code, field_type, list_catalogue FROM register_fields WHERE (register_key, code) IN (('lessons_learned','applied_to'),('warehouse','exit_reason'),('warehouse','exit_kind')) ORDER BY 1, 2`);
    expect(f.rows).toEqual([
      { register_key: 'lessons_learned', code: 'applied_to', field_type: 'list_code', list_catalogue: 'LessonAppliedTo' },
      { register_key: 'warehouse', code: 'exit_kind', field_type: 'list_code', list_catalogue: 'WarehouseExitKind' },
      { register_key: 'warehouse', code: 'exit_reason', field_type: 'list_code', list_catalogue: 'WarehouseExitReason' },
    ]);
    const k = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'WarehouseExitKind' ORDER BY sort_order`);
    expect(k.rows.map((r) => r.code)).toEqual(['repaired', 'written_off', 'returned_to_supplier']);
    // open on purpose: the exit document writes its own wording into the record (Q270) and the submit guard compares it (0066),
    // so no seeded label may repeat that wording, or the picker would rewrite the record's value to the code
    const lbl = await db.query(`SELECT code, label_en FROM list_values WHERE catalogue_code = 'WarehouseExitKind'`);
    for (const wording of ['Repaired back to stock', 'Written off', 'Returned to supplier']) {
      expect(lbl.rows.some((r) => r.code === wording || r.label_en.toLowerCase() === wording.toLowerCase())).toBe(false);
    }
    const c = await db.query(`SELECT code, allow_other FROM list_catalogues WHERE code IN ('LessonAppliedTo','WarehouseExitReason','WarehouseExitKind') ORDER BY code`);
    expect(c.rows).toEqual([{ code: 'LessonAppliedTo', allow_other: true }, { code: 'WarehouseExitKind', allow_other: true }, { code: 'WarehouseExitReason', allow_other: true }]);
  });

  it('accepts a listed value and keeps a typed one with the list_other warning', async () => {
    const t = await team(app, db, 'lessons_learned', 'lessons_learned', 7);
    const cat = (await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'LessonCategory' AND is_active ORDER BY sort_order LIMIT 1`)).rows[0].code as string;
    const base = { lesson_date: '2026-01-05', title: 'Rack earthing', category: cat, lesson: 'Check earthing before power-on' };
    const listed = await createRec(t, { ...base, applied_to: 'Design' });
    expect(listed.data.applied_to).toBe('Design');
    expect(listed.warnings ?? []).toEqual([]);
    const typed = await createRec(t, { ...base, applied_to: 'Next year tender' });
    expect(typed.data.applied_to).toBe('Next year tender');
    expect(typed.warnings).toEqual([expect.objectContaining({ path: '/data/applied_to', code: 'list_other' })]);
  });
});
