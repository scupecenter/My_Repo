import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 1701 (BI feed base, step 1): the setting integrations.bi_feed is off by default and changed only by a System Admin through admin_set_bi_feed; the scope reports:bi_read is held
 * alone and only by a named owner while the feed is on; bi_feed_gate() refuses when the feed is off or the caller is not a named owner; every read writes one audit row. Every case runs in a
 * transaction that is rolled back, so nothing it changes stays.
 */
let db: PgClient;
let adminId: string;
let ownerId: string;
let otherId: string;
const REASON = 'BI feed test';
const HASH = () => randomBytes(32).toString('hex');
const IN_A_WEEK = `now() + interval '7 days'`;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  ownerId = (await makeUser(db, { status: 'active' })).id;
  otherId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => {
  await db.end();
});

/** Runs fn as the user inside a transaction and rolls it back. */
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}
/** Inside a transaction: runs sql as the user, expects it to be refused with the code (or any error when code is null), and undoes only that statement. */
async function refusedAs(userId: string, code: string | null, sql: string, params: unknown[] = []): Promise<void> {
  await db.query('SAVEPOINT refusal');
  await beginAs(db, userId);
  await expect(db.query(sql, params)).rejects.toThrow(code ? new RegExp(`wf:${code}`) : /./);
  await db.query('ROLLBACK TO refusal');
}
const SET_FEED = 'SELECT admin_set_bi_feed($1::boolean, $2::int, $3::uuid[], $4::text) AS r';
const MAKE_TOKEN = (): [string] => [`SELECT api_token_create('BI report', $1::text[], ${IN_A_WEEK}, $2::text, $3::text, $4::text) AS r`];
const setFeed = (enabled: boolean, cap: number, owners: string[], reason = REASON) =>
  db.query('SELECT admin_set_bi_feed($1::boolean, $2::int, $3::uuid[], $4::text) AS r', [enabled, cap, owners, reason]);

describe('the base is switched off', () => {
  it('has the setting off, with no owner and the default row cap', async () => {
    const c = (await q<{ c: Record<string, unknown> }>(db, 'SELECT bi_feed_cfg() AS c'))[0]!.c;
    expect(c).toEqual({ enabled: false, row_cap: 1000, owner_ids: [] });
  });

  it('adds the BI scope next to the six read scopes', async () => {
    const s = (await q<{ s: string[] }>(db, 'SELECT api_token_scopes() AS s'))[0]!.s;
    expect(s).toEqual(expect.arrayContaining(['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read', 'reports:bi_read']));
    expect(s).toHaveLength(7);
  });

  it('refuses the gate while the feed is off, even for a named account', async () => {
    await as(ownerId, async () => {
      await refusedAs(ownerId, 'invalid_transition', 'SELECT bi_feed_gate()');
    });
  });
});

describe('the door admin_set_bi_feed', () => {
  it('is for a System Admin only', async () => {
    await as(ownerId, async () => {
      await refusedAs(ownerId, 'action_forbidden', SET_FEED, [true, 1000, [ownerId], REASON]);
      await refusedAs(ownerId, 'action_forbidden', 'SELECT bi_feed_state()');
    });
  });

  it('switches the feed on for a named ordinary account, shows it in the state and writes one audit row', async () => {
    await as(adminId, async () => {
      const before = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'bi_feed_update'`))[0]!.n;
      await setFeed(true, 500, [ownerId]);
      const st = (await q<{ s: { enabled: boolean; row_cap: number; owner_ids: string[] } }>(db, 'SELECT bi_feed_state() AS s'))[0]!.s;
      expect(st).toMatchObject({ enabled: true, row_cap: 500, owner_ids: [ownerId] });
      expect((await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'bi_feed_update'`))[0]!.n).toBe(before + 1);
      const last = await q<{ reason: string; after: { enabled: boolean } }>(db, `SELECT reason, after FROM audit_log WHERE action = 'bi_feed_update' ORDER BY id DESC LIMIT 1`);
      expect(last[0]).toMatchObject({ reason: REASON, after: { enabled: true } });
    });
  });

  it('refuses a missing reason, a row cap outside 100 to 5000, no owner while switching on, and an unchanged setting', async () => {
    await as(adminId, async () => {
      await refusedAs(adminId, null, SET_FEED, [true, 1000, [ownerId], '']);
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 99, [ownerId], REASON]);
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 5001, [ownerId], REASON]);
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 1000, [], REASON]);
      await refusedAs(adminId, 'invalid_transition', SET_FEED, [false, 1000, [], REASON]);   // the off default is already in force
    });
  });

  it('refuses a System Admin or an inactive account as an owner', async () => {
    const inactive = (await makeUser(db, { status: 'pending_assignment' })).id;
    await as(adminId, async () => {
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 1000, [adminId], REASON]);
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 1000, [inactive], REASON]);
    });
  });
});

describe('the gate and the token', () => {
  it('lets a named owner pass and returns the row cap; refuses anyone else', async () => {
    await as(adminId, async () => {
      await setFeed(true, 300, [ownerId]);
      await beginAs(db, ownerId);
      expect((await q<{ g: number }>(db, 'SELECT bi_feed_gate() AS g'))[0]!.g).toBe(300);
      await refusedAs(otherId, 'action_forbidden', 'SELECT bi_feed_gate()');
    });
  });

  it('makes a BI token only for a named owner, only alone, and only while the feed is on', async () => {
    const [sql] = MAKE_TOKEN();
    const args = (scopes: string[]): unknown[] => [scopes, 'bi' + randomBytes(3).toString('hex'), HASH(), REASON];
    await as(adminId, async () => {
      await db.query('SELECT admin_set_api_tokens(true, 77, 5, $1::text)', [REASON]);
      await refusedAs(ownerId, 'invalid_transition', sql, args(['reports:bi_read']));       // the feed is still off
      await beginAs(db, adminId);
      await setFeed(true, 1000, [ownerId]);
      await refusedAs(ownerId, 'validation_failed', sql, args(['reports:bi_read', 'sites:read']));   // held alone
      await refusedAs(otherId, 'action_forbidden', sql, args(['reports:bi_read']));          // not a named owner
      await beginAs(db, ownerId);
      const ok = (await db.query(sql, args(['reports:bi_read']))).rows[0].r as { scopes: string[] };
      expect(ok.scopes).toEqual(['reports:bi_read']);
      const plain = (await db.query(sql, args(['sites:read']))).rows[0].r as { scopes: string[] };   // the other scopes are unchanged
      expect(plain.scopes).toEqual(['sites:read']);
    });
  });
});

describe('the feed stops at once', () => {
  it('refuses the gate the moment the owner is removed or the feed is switched off', async () => {
    await as(adminId, async () => {
      await setFeed(true, 300, [ownerId]);
      await beginAs(db, ownerId);
      expect((await q<{ g: number }>(db, 'SELECT bi_feed_gate() AS g'))[0]!.g).toBe(300);
      await beginAs(db, adminId);
      await setFeed(true, 300, [otherId]);                                     // the owner is replaced
      await refusedAs(ownerId, 'action_forbidden', 'SELECT bi_feed_gate()');
      await beginAs(db, adminId);
      await setFeed(false, 300, []);
      await refusedAs(otherId, 'invalid_transition', 'SELECT bi_feed_gate()');
    });
  });

  it('refuses a plain database write of the setting, and an owner list over 20 accounts', async () => {
    await as(adminId, async () => {
      await refusedAs(adminId, null, `UPDATE settings SET value = '{"enabled": true, "row_cap": 1000, "owner_ids": []}'::jsonb WHERE key = 'integrations.bi_feed'`);
      const many = Array.from({ length: 21 }, () => '00000000-0000-4000-8000-0000000000aa');
      await refusedAs(adminId, 'validation_failed', SET_FEED, [true, 1000, many, REASON]);
    });
  });
});

describe('the audit of a read', () => {
  it('writes one bi_feed_read row with the dataset, the rows, the page and the token id', async () => {
    await as(ownerId, async () => {
      const tok = '00000000-0000-4000-8000-000000000001';
      await db.query(`SELECT bi_feed_audit_read('sites', 120, 2, $1::uuid)`, [tok]);
      const r = await q<{ entity_id: string; after: { rows: number; page: number; token_id: string } }>(db, `SELECT entity_id, after FROM audit_log WHERE action = 'bi_feed_read' ORDER BY id DESC LIMIT 1`);
      expect(r[0]).toMatchObject({ entity_id: 'sites', after: { rows: 120, page: 2, token_id: tok } });
    });
  });

  it('refuses a dataset key that is not a plain key', async () => {
    await as(ownerId, async () => {
      await expect(db.query(`SELECT bi_feed_audit_read('Bad Key;', 1, 1)`)).rejects.toThrow(/not a dataset key/);
    });
  });
});

describe('the files', () => {
  it('keeps the migration and its db/sql mirror byte-identical', () => {
    const root = join(__dirname, '..', '..', '..');
    const a = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '1701_bi_feed', 'migration.sql'));
    const b = readFileSync(join(root, 'db', 'sql', '1701_bi_feed.sql'));
    expect(a.equals(b)).toBe(true);
  });
});
