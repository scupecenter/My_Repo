import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client as PgClient } from 'pg';
import { superDb } from './helpers';
import { cellInput } from '../src/site-master/site-master.service';

/** E12 follow-up (migration 1110): the note type for task inputs and Site Master columns. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('note type of task inputs and Site Master columns', () => {
  it('is accepted by both columns and a note takes any text', async () => {
    const t = await db.query(`SELECT code FROM task_definitions LIMIT 1`);
    const code = (t.rows[0]?.code as string | undefined) ?? 'A1';
    await db.query(`INSERT INTO template_task_fields (task_code, field_key, label, field_type) VALUES ($1, 'v:zz_note_test', 'Note test', 'note')`, [code]);
    try {
      expect((await db.query(`SELECT field_type FROM template_task_fields WHERE field_key = 'v:zz_note_test'`)).rows[0].field_type).toBe('note');
      await expect(db.query(`INSERT INTO template_task_fields (task_code, field_key, label, field_type) VALUES ($1, 'v:zz_bad', 'Bad', 'bogus')`, [code])).rejects.toThrow();
      expect((await db.query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosrc LIKE '%''text'', ''number'', ''date'', ''list'', ''yes_no''%' AND p.prosrc NOT LIKE '%''note''%'`)).rows[0].n).toBe(0);
      expect((await db.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'master_columns_value_type_chk'`)).rows[0].d).toContain('note');
    } finally {
      await db.query(`DELETE FROM template_task_fields WHERE field_key = 'v:zz_note_test'`);
    }
  });

  it('the cell editor of a note input is the note editor; other types are unchanged', () => {
    expect(cellInput('v:x', 'note', null, undefined)).toEqual({ input_type: 'note' });
    expect(cellInput('v:x', 'text', null, undefined)).toEqual({ input_type: 'text' });
    expect(cellInput('planned_date', 'note', null, undefined)).toEqual({ input_type: 'date' });
  });
});
