import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Data reset: the messaging and meetings tables carry a KEEP decision in data_reset_plan() (the coverage guard of data_reset_core refuses a reset otherwise).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('data_reset_plan covers the messaging tables', () => {
  it('names every table of 2100, 2110 and 2120', async () => {
    const def: string = (await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`)).rows[0].d;
    for (const t of ['message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_thread_prefs', 'connect_meetings', 'connect_meeting_participants', 'connect_meeting_decisions', 'user_presence']) expect(def, t).toContain(`'${t}'`);
  });
});
