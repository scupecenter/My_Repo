import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';

/**
 * P0 batch 1 item 2 (migration 202701011500): the permissive sham_app
 * USING (true) policies on pmo_contracts / pmo_contract_amendments /
 * pmo_contract_events / pmo_wiring_checks are replaced by grant+region
 * scope. Item 1 (PUBLIC EXECUTE) is solely #4659 / migration
 * 202701011401 and is proven there, not duplicated here. These are the
 * negative proofs: a session with no signed actor, a plain user, a
 * wrong-region contract holder and a forged journal row are all refused
 * as sham_app, while the in-scope holder still reads and writes.
 */
let app: NestExpressApplication;
let db: PgClient;
let contractInId: string;
let contractOutId: string;
const REF_IN = `P0-RLS-IN-${process.pid}`;
const REF_OUT = `P0-RLS-OUT-${process.pid}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const siteIn = await makeSite(db, 5, { prefix: 'P0IN' });
  const siteOut = await makeSite(db, 6, { prefix: 'P0OUT' });
  const a = await db.query(
    `INSERT INTO pmo_contracts (contract_ref, title_en, site_id) VALUES ($1, 'P0 in scope', $2) RETURNING id`,
    [REF_IN, siteIn.id],
  );
  contractInId = a.rows[0].id as string;
  const b = await db.query(
    `INSERT INTO pmo_contracts (contract_ref, title_en, site_id) VALUES ($1, 'P0 out of scope', $2) RETURNING id`,
    [REF_OUT, siteOut.id],
  );
  contractOutId = b.rows[0].id as string;
  await db.query(
    `INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', NULL)`,
    [contractInId],
  );
  await db.query(
    `INSERT INTO pmo_wiring_checks (kind, item_key, status, checked_by) VALUES ('module', $1, 'verified', 'p0-fixture')`,
    [REF_IN],
  );
});
afterAll(async () => {
  await db.query('DELETE FROM pmo_wiring_checks WHERE item_key = $1', [REF_IN]);
  await db.query(
    'DELETE FROM pmo_contract_events WHERE contract_id IN (SELECT id FROM pmo_contracts WHERE contract_ref = ANY($1))',
    [[REF_IN, REF_OUT]],
  );
  await db.query('DELETE FROM pmo_contracts WHERE contract_ref = ANY($1)', [[REF_IN, REF_OUT]]);
  await db.end();
  await app.close();
});

/** Run fn as sham_app inside a signed session for userId; always roll back. */
async function asShamApp<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE sham_app');
    await beginAs(db, userId);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

/** A refused statement aborts the transaction; isolate each expected refusal in a savepoint and pin SQLSTATE 42501 (RLS). */
async function expectRefused(fn: () => Promise<unknown>): Promise<void> {
  await db.query('SAVEPOINT p0_refused');
  try {
    await expect(fn()).rejects.toMatchObject({ code: '42501' });
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT p0_refused');
    await db.query('RELEASE SAVEPOINT p0_refused');
  }
}

describe('P0 RLS scope, item 2 only (202701011500)', () => {
  it('a sham_app session with no signed actor reads nothing and forges nothing', async () => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE sham_app');
      const contracts = await db.query('SELECT count(*)::int AS n FROM pmo_contracts WHERE id = ANY($1)', [
        [contractInId, contractOutId],
      ]);
      expect(contracts.rows[0].n).toBe(0);
      const events = await db.query('SELECT count(*)::int AS n FROM pmo_contract_events WHERE contract_id = $1', [
        contractInId,
      ]);
      expect(events.rows[0].n).toBe(0);
      const wiring = await db.query('SELECT count(*)::int AS n FROM pmo_wiring_checks WHERE item_key = $1', [REF_IN]);
      expect(wiring.rows[0].n).toBe(0);
      await expectRefused(() =>
        db.query(`INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', NULL)`, [
          contractInId,
        ]),
      );
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('no permissive (true) policy remains on the four P0 tables', async () => {
    const r = await db.query(
      `SELECT count(*)::int AS n FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('pmo_contracts', 'pmo_contract_amendments', 'pmo_contract_events', 'pmo_wiring_checks')
          AND (qual = 'true' OR with_check = 'true')`,
    );
    expect(r.rows[0].n).toBe(0);
  });

  it('a plain user with no contract grant reads and writes nothing as sham_app', async () => {
    const plain = await actor(app, db, { grants: [['sites', 'view']], regions: [5] });
    await asShamApp(plain.user.id, async () => {
      const seen = await db.query('SELECT count(*)::int AS n FROM pmo_contracts WHERE id = ANY($1)', [
        [contractInId, contractOutId],
      ]);
      expect(seen.rows[0].n).toBe(0);
      await expectRefused(() =>
        db.query(`INSERT INTO pmo_contracts (contract_ref, title_en) VALUES ($1, 'forged')`, [`${REF_IN}-FORGED`]),
      );
      await expectRefused(() =>
        db.query(
          `INSERT INTO pmo_wiring_checks (kind, item_key, status, checked_by) VALUES ('module', 'p0', 'verified', $1)`,
          [plain.user.id],
        ),
      );
    });
  });

  it('a region-5 contract holder sees the region-5 contract only, never region 6', async () => {
    const holder = await actor(app, db, {
      grants: [
        ['contract_lifecycle', 'view'],
        ['contract_lifecycle', 'create'],
        ['contract_lifecycle', 'edit'],
      ],
      regions: [5],
    });
    const other = await actor(app, db, { grants: [['sites', 'view']], regions: [5] });
    const plainOtherId = other.user.id;
    await asShamApp(holder.user.id, async () => {
      const seen = await db.query('SELECT contract_ref FROM pmo_contracts WHERE id = ANY($1) ORDER BY contract_ref', [
        [contractInId, contractOutId],
      ]);
      expect(seen.rows.map((x: { contract_ref: string }) => x.contract_ref)).toEqual([REF_IN]);
      const upd = await db.query(`UPDATE pmo_contracts SET title_en = 'hijacked' WHERE id = $1`, [contractOutId]);
      expect(upd.rowCount).toBe(0);
      await expectRefused(() =>
        db.query(
          `INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', $2)`,
          [contractOutId, holder.user.id],
        ),
      );
      await expectRefused(() =>
        db.query(`INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', NULL)`, [
          contractInId,
        ]),
      );
      await expectRefused(() =>
        db.query(
          `INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', $2)`,
          [contractInId, plainOtherId],
        ),
      );
      const ev = await db.query(
        `INSERT INTO pmo_contract_events (contract_id, event_type, actor_id) VALUES ($1, 'note', $2) RETURNING id`,
        [contractInId, holder.user.id],
      );
      expect(ev.rowCount).toBe(1);
    });
  });

  it('an admin.settings viewer writes wiring checks only in their own name', async () => {
    const admin = await actor(app, db, { grants: [['admin.settings', 'view']], regions: null });
    await asShamApp(admin.user.id, async () => {
      const ok = await db.query(
        `INSERT INTO pmo_wiring_checks (kind, item_key, status, checked_by) VALUES ('module', 'p0', 'verified', $1) RETURNING id`,
        [admin.user.id],
      );
      expect(ok.rowCount).toBe(1);
      await expectRefused(() =>
        db.query(
          `INSERT INTO pmo_wiring_checks (kind, item_key, status, checked_by) VALUES ('module', 'p0', 'verified', 'someone-else')`,
        ),
      );
    });
  });
});
