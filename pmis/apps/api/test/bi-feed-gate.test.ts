import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** The BI feed gate (migration 1701): off by default; when on, only a named owner account passes and gets the row cap; every read goes through it. */
let app: NestExpressApplication;
let db: Pg;
let owner: Actor;
let other: Actor;
let saved: unknown = null;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  owner = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'integrations.bi_feed'`)).rows[0]?.value ?? null;
});
afterAll(async () => {
  if (saved !== null) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'integrations.bi_feed'`, [JSON.stringify(saved)]);
  else await db.query(`DELETE FROM settings WHERE key = 'integrations.bi_feed'`);
  await db.end();
  await app.close();
});

async function gateAs(userId: string): Promise<number> {
  const c = new (await import('pg')).Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await beginAs(c, userId);
    return Number((await c.query('SELECT bi_feed_gate() AS cap')).rows[0].cap);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
}
const setFeed = (v: unknown) => db.query(`INSERT INTO settings (key, value) VALUES ('integrations.bi_feed', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(v)]);

describe('bi_feed_gate', () => {
  it('refuses everyone while the feed is off (also an owner account), the default state', async () => {
    await setFeed({ enabled: false, row_cap: 1000, owner_ids: [] });
    await expect(gateAs(owner.user.id)).rejects.toThrow(/switched off/);
    await setFeed({ enabled: false, row_cap: 1000, owner_ids: [owner.user.id] });
    await expect(gateAs(owner.user.id)).rejects.toThrow(/switched off/);
  });
  it('when on, only a named owner account passes and gets the row cap', async () => {
    await setFeed({ enabled: true, row_cap: 250, owner_ids: [owner.user.id] });
    expect(await gateAs(owner.user.id)).toBe(250);
    await expect(gateAs(other.user.id)).rejects.toThrow(/not an owner/);
  });
});
