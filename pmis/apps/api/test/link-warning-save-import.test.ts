import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** LH-4 (migration 1003): a link value that fails the catalogue is a warning on the save response and on the staged row of the data upload; it never blocks. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('link warning', () => {
  it('is reported by the staging of the data upload, which stores it on the row, and the staging owner may call it', async () => {
    const row = (await db.query(`SELECT pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure) AS d`)).rows[0].d as string;
    expect(row).toContain('register_link_warnings');
    const batch = (await db.query(`SELECT pg_get_functiondef('public.imp_stage_register_batch(text,integer,text,text,text,uuid,jsonb)'::regprocedure) AS d`)).rows[0].d as string;
    expect(batch).toContain('hold_reason, warnings)');
    const g = (await db.query(`SELECT has_function_privilege('pmis_definer', 'public.register_link_warnings(text,jsonb,uuid)', 'EXECUTE') AS ok`)).rows[0].ok;
    expect(g).toBe(true);
  });
});
