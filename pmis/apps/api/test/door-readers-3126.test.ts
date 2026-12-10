import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** public form flag reader: a definer function granted to the application role proves its caller inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const src = async (sig: string): Promise<string> => (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.${sig}'::regprocedure`)).rows[0].prosrc as string;

describe('door proof (3126)', () => {
  it('public_forms_config_public refuses a session with no signed proof', async () => {
    const s = await src('public_forms_config_public()');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain("public.app_ctx_get('job_name') IS DISTINCT FROM 'public_form'");
    expect(s).toContain('insufficient_privilege');
  });
});
