import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** U-18 (migration 3991): the migration's preflight aborts when a legacy projection table holds a row with no register_records copy. */
let db: PgClient;

beforeAll(async () => {
  db = await superDb();
  await db.query(`CREATE TABLE public.guard_scratch_reg (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, register_record_id uuid)`);
  // the guard runs as its definer owner, so the scratch table must be readable by that owner
  await db.query(`GRANT SELECT ON public.guard_scratch_reg TO sham_definer, pmis_definer`);
});
afterAll(async () => {
  await db.query(`DROP TABLE IF EXISTS public.guard_scratch_reg`);
  await db.end();
});

describe('reg_projection_guard (3991)', () => {
  it('passes when every row is linked and raises on an orphan', async () => {
    const linked = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, is_global, state, is_current, version_no, data, approved_at) VALUES (gen_random_uuid(), 'rf_design', true, 'approved', true, 1, '{}'::jsonb, now()) RETURNING id`,
    )).rows[0]!.id as string;
    await db.query(`INSERT INTO public.guard_scratch_reg (register_record_id) VALUES ($1)`, [linked]);
    await expect(db.query(`SELECT public.reg_projection_guard('guard_scratch_reg', 'rf_design', 'link')`)).resolves.toBeDefined();
    await db.query(`INSERT INTO public.guard_scratch_reg (register_record_id) VALUES (NULL)`);
    await expect(db.query(`SELECT public.reg_projection_guard('guard_scratch_reg', 'rf_design', 'link')`)).rejects.toThrow(/without a register_records projection/);
  });
});
