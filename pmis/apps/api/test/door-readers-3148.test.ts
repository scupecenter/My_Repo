import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 4268: the workspace-by-id lookup returns the encrypted bot token and signing secret, so it proves an admin inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door proof (3148)', () => {
  it('slack_workspace_lookup_by_id requires the System Admin right in its body', async () => {
    const r = await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.slack_workspace_lookup_by_id(uuid)'::regprocedure`);
    expect(r.rows[0].prosrc).toMatch(/PERFORM public\.calc_require_admin\('admin\.settings', (true|false)\)/); // the live body is the one 9310 installs
  });
});
