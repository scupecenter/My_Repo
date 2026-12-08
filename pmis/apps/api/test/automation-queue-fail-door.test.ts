import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 8105 (SEC-PL-1789): automation_queue_fail has a caller check. It needs a signed-in actor and only touches queue rows the caller created. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const FN = 'public.automation_queue_fail(text, text)';

describe('automation_queue_fail caller check', () => {
  it('refuses a call without a signed-in actor', async () => {
    await expect(db.query(`SELECT ${FN.replace('(text, text)', "('no-such-key', 'boom')")}`)).rejects.toThrow(/no signed-in actor/);
  });
  it('is a definer door: the definer owns it, PUBLIC cannot execute it, the application role can', async () => {
    const r = await db.query(`SELECT p.prosecdef AS definer, pg_get_userbyid(p.proowner) AS owner,
      has_function_privilege('public', '${FN}', 'EXECUTE') AS pub, has_function_privilege('pmis_app', '${FN}', 'EXECUTE') AS app
      FROM pg_proc p WHERE p.oid = '${FN}'::regprocedure`);
    expect(r.rows[0]).toEqual({ definer: true, owner: 'pmis_definer', pub: false, app: true });
  });
  it('updates only the rows the caller queued, and only while they are still queued', async () => {
    const r = await db.query(`SELECT prosrc FROM pg_proc WHERE oid = '${FN}'::regprocedure`);
    expect(r.rows[0].prosrc).toContain('created_by = public.app_actor()');
    expect(r.rows[0].prosrc).toContain("status = 'queued'");
    expect(r.rows[0].prosrc).toContain('public.app_actor() IS NULL');
  });
});
