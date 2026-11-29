import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1162 (R2-11): the comment emoji list and reply window default sensibly, and the needs-reply list is a JSON array. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('comment settings (1162)', () => {
  it('defaults to three emoji and a 30 day reply window', async () => {
    const r = await db.query('SELECT comment_settings_json() AS s, comment_reaction_list() AS l');
    expect(r.rows[0].s.emojis).toEqual(['👍', '✅', '👀']);
    expect(r.rows[0].s.needs_reply_days).toBe(30);
    expect(r.rows[0].l).toEqual(['👍', '✅', '👀']);
  });
});
