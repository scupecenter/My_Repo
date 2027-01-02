import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Reader doors of 202701021512_chat_any_event_video_link: a session with no signed-in actor, no signed job and no trigger is refused.
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('reader doors (202701021512_chat_any_event_video_link.sql)', () => {
  it('video_link_json: pmis_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT video_link_json()`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
