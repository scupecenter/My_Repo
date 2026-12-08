import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** media annotation region: a definer function granted to the application role proves its caller inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const src = async (sig: string): Promise<string> => (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.${sig}'::regprocedure`)).rows[0].prosrc as string;

describe('door proof (3121)', () => {
  it('media_annotation_region refuses a session with no signed proof', async () => {
    const s = await src('media_annotation_region(text, uuid)');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain('insufficient_privilege');
  });
});
