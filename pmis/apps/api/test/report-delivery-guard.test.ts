import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Migration 8633 (audit P-M19, P-L9): the snapshot is the sender's; a sender is limited and capped; the purge really deletes. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const asApp = async <T>(userId: string, fn: () => Promise<T>): Promise<T> => {
  await db.query('SET ROLE pmis_app');
  try {
    await db.query('BEGIN');
    await beginAs(db, userId);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
    await db.query('RESET ROLE');
  }
};

const addDelivery = async (by: string, ageDays = 0) =>
  (await db.query(`INSERT INTO report_deliveries (report_key, params, as_of, row_count, snapshot, created_by, created_at) VALUES ('x', '{}', now(), 1, '{"k":1}', $1, now() - make_interval(days => $2)) RETURNING id`, [by, ageDays])).rows[0].id as string;

describe('report_delivery_snapshot: the sender only', () => {
  it('returns the figures to the sender; a System Admin and another user get not_found', async () => {
    const sender = await actor(app, db, { grants: [['sites', 'view']] });
    const id = await addDelivery(sender.user.id);
    expect((await asApp(sender.user.id, () => db.query(`SELECT report_delivery_snapshot($1::uuid) AS j`, [id]))).rows[0].j).toEqual({ k: 1 });
    const admin = await plainAdmin(app, db);
    await expect(asApp(admin.user.id, () => db.query(`SELECT report_delivery_snapshot($1::uuid) AS j`, [id]))).rejects.toThrow(/not_found/);
    const other = await actor(app, db, { grants: [['sites', 'view']] });
    await expect(asApp(other.user.id, () => db.query(`SELECT report_delivery_snapshot($1::uuid) AS j`, [id]))).rejects.toThrow(/not_found/);
  });
});

describe('report_delivery_guard: limiter and quota', () => {
  it('refuses the 11th delivery in a minute with rate_limited', async () => {
    const u = await actor(app, db, { grants: [['sites', 'view']] });
    for (let i = 0; i < 10; i++) await addDelivery(u.user.id);
    await expect(asApp(u.user.id, () => db.query(`SELECT report_delivery_guard('{"k":1}'::jsonb)`))).rejects.toThrow(/rate_limited/);
  });
  it('refuses a sender who keeps 500 deliveries, and a snapshot over 8 MB', async () => {
    const u = await actor(app, db, { grants: [['sites', 'view']] });
    await db.query(`INSERT INTO report_deliveries (report_key, params, as_of, row_count, snapshot, created_by, created_at) SELECT 'x', '{}', now(), 1, '{}', $1, now() - interval '2 days' FROM generate_series(1, 500)`, [u.user.id]);
    await expect(asApp(u.user.id, () => db.query(`SELECT report_delivery_guard('{"k":1}'::jsonb)`))).rejects.toThrow(/quota_reached|500/);
    const v = await actor(app, db, { grants: [['sites', 'view']] });
    await expect(asApp(v.user.id, () => db.query(`SELECT report_delivery_guard(jsonb_build_object('k', repeat('a', 9000000)))`))).rejects.toThrow(/too_large|8 MB/);
  });
});

describe('report_delivery_purge: real deletion', () => {
  const asJob = async <T>(role: string, fn: () => Promise<T>): Promise<T> => {
    await db.query(`SET ROLE ${role}`);
    try {
      await db.query('BEGIN');
      await beginAs(db, null, { via: 'job', jobName: 'log_purge' });
      return await fn();
    } finally {
      await db.query('ROLLBACK');
      await db.query('RESET ROLE');
    }
  };

  it('deletes deliveries older than the retention and keeps the newer ones, from the job context', async () => {
    const u = await actor(app, db, { grants: [['sites', 'view']] });
    const old = await addDelivery(u.user.id, 4000);
    const fresh = await addDelivery(u.user.id, 1);
    const { n, left } = await asJob('pmis_app', async () => {
      const r = await db.query(`SELECT report_delivery_purge() AS n`);
      const rows = await db.query(`SELECT id FROM report_deliveries WHERE id = ANY($1::uuid[])`, [[old, fresh]]);
      return { n: Number(r.rows[0].n), left: rows.rows.map((x) => x.id) };
    });
    expect(n).toBeGreaterThanOrEqual(1);
    expect(left).toEqual([fresh]);
  });

  it('is refused for a signed-in user of the app role, and for the app role without a context; closed to PUBLIC', async () => {
    const u = await actor(app, db, { grants: [['sites', 'view']] });
    const old = await addDelivery(u.user.id, 4000);
    await expect(asApp(u.user.id, () => db.query(`SELECT report_delivery_purge()`))).rejects.toThrow(/job only/i);
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT report_delivery_purge()`)).rejects.toThrow(/job only|insufficient/i);
    } finally {
      await db.query('RESET ROLE');
    }
    const still = await db.query(`SELECT id FROM report_deliveries WHERE id = $1`, [old]);
    expect(still.rows).toHaveLength(1);
    const p = await db.query(`SELECT has_function_privilege('public', 'report_delivery_purge()', 'EXECUTE') AS pub, has_function_privilege('pmis_app', 'report_delivery_purge()', 'EXECUTE') AS app`);
    expect(p.rows[0]).toEqual({ pub: false, app: true });
  });
});

describe('report_company_prepare: the sender right', () => {
  it('is refused for a signed-in user without view and edit of Contractors, with the switch ON (9452)', async () => {
    const saved = (await db.query(`SELECT value FROM settings WHERE key = 'reports.company_contacts'`)).rows[0]?.value;
    await db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'reports.company_contacts'`);
    try {
      const u = await actor(app, db, { grants: [['contractors', 'view']] });
      await expect(asApp(u.user.id, () => db.query(`SELECT report_company_prepare(ARRAY[gen_random_uuid()])`))).rejects.toThrow(/Contractors/);
    } finally {
      if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.company_contacts'`, [JSON.stringify(saved)]);
    }
  });
});
