import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Wave 0 LINK-12 (migration 202612311245): dismantle approval retires only
 * the explicitly selected assets. Every case runs inside a transaction
 * that is rolled back, so the shared database and the asset settings are
 * left exactly as found.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let other: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  other = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const suffix = () => randomBytes(4).toString('hex').toUpperCase();

async function inTx<T>(run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
}

/** An expected database refusal aborts the transaction; a savepoint keeps the rest of the case usable. */
async function rejectsInTx(run: () => Promise<unknown>) {
  await db.query('SAVEPOINT link12_expected_refusal');
  try {
    await expect(run()).rejects.toThrow();
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT link12_expected_refusal');
    await db.query('RELEASE SAVEPOINT link12_expected_refusal');
  }
}

async function enableAssets() {
  await db.query(
    `UPDATE settings SET value = value || '{"enabled": true}'::jsonb, updated_at = now()
      WHERE key IN ('assets.register', 'assets.auto_create', 'assets.decommission')`,
  );
}

async function threeAssets() {
  const site = await makeSite(db, 5, { prefix: 'L12' });
  const ids: string[] = [];
  for (const label of ['A1', 'A2', 'A3']) {
    const code = `L12-${label}-${suffix()}`;
    const r = await db.query(
      `INSERT INTO asset_lifecycle (code, asset_ref, title_en, status, site_id, quantity, custom, created_by, updated_by)
       VALUES ($1, $1, $2, 'in_service', $3, 1, '{}'::jsonb, $4, $4) RETURNING id`,
      [code, `Asset ${label}`, site.id, admin.user.id],
    );
    ids.push(r.rows[0].id as string);
    await db.query(
      `INSERT INTO om_pm_plans (code, title_en, site_id, asset_id, status)
       VALUES ($1, 'PM plan', $2, $3, 'active')`,
      [`PM-${code}`.slice(0, 64), site.id, r.rows[0].id],
    );
  }
  return { site, ids };
}

async function dismantleRecord(siteId: string, region: number, data: Record<string, unknown>) {
  const r = await db.query(
    `INSERT INTO register_records
       (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, state, is_current, data)
     VALUES ($1, 1, 'dismantle', 'te', $2, $3, false, 'in_approval', false, $4::jsonb)
     RETURNING id`,
    [
      randomUUID(),
      siteId,
      region,
      JSON.stringify({ rfd_date: new Date().toISOString().slice(0, 10), ...data }),
    ],
  );
  return r.rows[0].id as string;
}

const assetState = async (id: string) =>
  (await db.query('SELECT status, site_id FROM asset_lifecycle WHERE id = $1', [id])).rows[0];
const pmState = async (assetId: string) =>
  (await db.query('SELECT status FROM om_pm_plans WHERE asset_id = $1', [assetId])).rows[0].status;

describe('LINK-12 dismantle approval touches only the selected assets', () => {
  it('one asset_id retires A1 and cancels its PM plan; A2 and A3 stay in service on site', async () => {
    await inTx(async () => {
      await enableAssets();
      const { site, ids } = await threeAssets();
      const rec = await dismantleRecord(site.id, site.region, { asset_id: ids[0]! });
      await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [rec]);
      expect(await assetState(ids[0]!)).toMatchObject({ status: 'retired', site_id: null });
      expect(await assetState(ids[1]!)).toMatchObject({ status: 'in_service', site_id: site.id });
      expect(await assetState(ids[2]!)).toMatchObject({ status: 'in_service', site_id: site.id });
      expect(await pmState(ids[0]!)).toBe('cancelled');
      expect(await pmState(ids[1]!)).toBe('active');
    });
  });

  it('no selection and an unconfirmed list are refused; nothing is retired', async () => {
    await inTx(async () => {
      await enableAssets();
      const { site } = await threeAssets();
      const bare = await dismantleRecord(site.id, site.region, {});
      await expect(
        db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [bare]),
      ).rejects.toThrow(/select the asset to dismantle/);
    });
    await inTx(async () => {
      await enableAssets();
      const { site, ids } = await threeAssets();
      const listed = await dismantleRecord(site.id, site.region, { asset_ids: [ids[0]!, ids[1]!] });
      await expect(
        db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [listed]),
      ).rejects.toThrow(/confirm the dismantle asset list/);
    });
  });

  it('a confirmed list retires exactly the listed assets', async () => {
    await inTx(async () => {
      await enableAssets();
      const { site, ids } = await threeAssets();
      const rec = await dismantleRecord(site.id, site.region, {
        asset_ids: [ids[0]!, ids[1]!],
        asset_ids_confirmed: true,
      });
      await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [rec]);
      expect((await assetState(ids[0]!)).status).toBe('retired');
      expect((await assetState(ids[1]!)).status).toBe('retired');
      expect(await assetState(ids[2]!)).toMatchObject({ status: 'in_service', site_id: site.id });
    });
  });

  it('the proposer cannot approve, and a linked steering submission must be approved first', async () => {
    await inTx(async () => {
      await enableAssets();
      const { ids } = await threeAssets();
      const mk = async (assetId: string, proposedBy: string, steering: string | null) =>
        (
          await db.query(
            `INSERT INTO asset_disposal_requests (code, asset_id, reason, proposed_by, steering_submission_id)
             VALUES ($1, $2, 'end of life', $3, $4) RETURNING id`,
            [`DSP-L12-${suffix()}`, assetId, proposedBy, steering],
          )
        ).rows[0].id as string;
      await beginAs(db, admin.user.id, {});
      const own = await mk(ids[0]!, admin.user.id, null);
      await rejectsInTx(() =>
        db.query(`SELECT asset_disposal_decide_json($1::uuid, 'approve', '{}'::jsonb, 'approve mine')`, [own]),
      );
      const committee = (
        await db.query(
          `INSERT INTO steering_committees (code, name_en, created_by) VALUES ($1, 'LINK-12 committee', $2) RETURNING id`,
          [`link12-${suffix().toLowerCase()}`, other.user.id],
        )
      ).rows[0].id as string;
      const submission = (
        await db.query(
          `INSERT INTO steering_submissions (committee_id, kind, title, presenter_id, stage)
           VALUES ($1, 'other', 'LINK-12 disposal', $2, 'committee') RETURNING id`,
          [committee, other.user.id],
        )
      ).rows[0].id as string;
      const linked = await mk(ids[1]!, other.user.id, submission);
      await rejectsInTx(() =>
        db.query(`SELECT asset_disposal_decide_json($1::uuid, 'approve', '{}'::jsonb, 'approve linked')`, [linked]),
      );
      const states = await db.query(
        'SELECT state FROM asset_disposal_requests WHERE id IN ($1, $2) ORDER BY code',
        [own, linked],
      );
      expect(states.rows.map((r: { state: string }) => r.state)).toEqual(['proposed', 'proposed']);
    });
  });

  it('approval by another user cancels the PM plan at approve time', async () => {
    await inTx(async () => {
      await enableAssets();
      const { ids } = await threeAssets();
      const req = (
        await db.query(
          `INSERT INTO asset_disposal_requests (code, asset_id, reason, proposed_by)
           VALUES ($1, $2, 'end of life', $3) RETURNING id`,
          [`DSP-L12-${suffix()}`, ids[0]!, other.user.id],
        )
      ).rows[0].id as string;
      await beginAs(db, admin.user.id, {});
      const out = await db.query(
        `SELECT asset_disposal_decide_json($1::uuid, 'approve', '{}'::jsonb, 'approved for dismantle') AS j`,
        [req],
      );
      expect(out.rows[0].j.state).toBe('dismantling');
      expect(out.rows[0].j.dismantle_record_id).not.toBeNull();
      expect(await pmState(ids[0]!)).toBe('cancelled');
      expect(await pmState(ids[1]!)).toBe('active');
      const rec = await db.query('SELECT data FROM register_records WHERE id = $1', [
        out.rows[0].j.dismantle_record_id,
      ]);
      expect(rec.rows[0].data.asset_id).toBe(ids[0]!);
    });
  });
});
