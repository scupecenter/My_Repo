import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** typed links readers: a definer function granted to the application role proves its caller inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const src = async (sig: string): Promise<string> => (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.${sig}'::regprocedure`)).rows[0].prosrc as string;

describe('door proof (3110)', () => {
  it('register_links_of refuses a session with no signed proof', async () => {
    const s = await src('register_links_of(text)');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain('insufficient_privilege');
  });
  it('record_critical_path refuses a session with no signed proof', async () => {
    const s = await src('record_critical_path(text, uuid)');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain('insufficient_privilege');
  });
});
