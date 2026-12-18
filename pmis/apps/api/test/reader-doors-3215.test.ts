import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Reader doors of 891_dash_registers_open: a session with no signed-in actor, no signed job and no trigger is refused.
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('reader doors (891_dash_registers_open.sql)', () => {
  it('registers_open_cfg_json: pmis_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT registers_open_cfg_json()`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
