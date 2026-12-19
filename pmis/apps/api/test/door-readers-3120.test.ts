import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** settings and bins readers: a definer function granted to the application role proves its caller inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const src = async (sig: string): Promise<string> => (await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.${sig}'::regprocedure`)).rows[0].prosrc as string;

describe('door proof (3120)', () => {
  it('ent_lock_settings_json refuses a session with no signed proof', async () => {
    const s = await src('ent_lock_settings_json()');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain('insufficient_privilege');
  });
  it('wh_bins_settings_json refuses a session with no signed proof', async () => {
    const s = await src('wh_bins_settings_json()');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain('insufficient_privilege');
  });
  it('warehouse_item_bins_list refuses a session with no signed proof', async () => {
    const s = await src('warehouse_item_bins_list(uuid, uuid)');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain('insufficient_privilege');
  });
  it('document_ocr_options refuses a session with no signed proof', async () => {
    const s = await src('document_ocr_options()');
    expect(s).toContain('public.app_actor() IS NULL');
    expect(s).toContain("coalesce(public.app_ctx() ->> 'via', '') <> 'job'");
    expect(s).toContain('insufficient_privilege');
  });
});
