import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 1239, contract 0.15.1239: the team safety certificates in the dashboard alerts strip. The counts are those of the daily contractor alert (active teams,
 * certificate expired or within the lead time); a caller without the Contractors view gets null, never a number. The test files share one database, so the
 * counts are compared before and after this test's own rows.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const TAG = `TC${Date.now()}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.query(`DELETE FROM external_teams WHERE name LIKE $1`, [`${TAG}%`]);
  await db.query(`DELETE FROM external_parties WHERE name LIKE $1`, [`${TAG}%`]);
  await db.end();
  await app.close();
});

describe('alerts strip: team safety certificates', () => {
  it('counts an expired and a soon-ending certificate for an admin, and shows a caller without the Contractors view nothing', async () => {
    const before = (await admin.api.call('get', '/dashboard/alerts-strip')).body.team_certs ?? { expired: 0, soon: 0 };
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`${TAG} party`])).rows[0].id as string;
    await db.query(`INSERT INTO external_teams (party_id, name, safety_cert_expiry) VALUES ($1, $2, current_date - 5)`, [party, `${TAG} expired`]);
    await db.query(`INSERT INTO external_teams (party_id, name, safety_cert_expiry) VALUES ($1, $2, current_date + 3)`, [party, `${TAG} soon`]);
    const after = (await admin.api.call('get', '/dashboard/alerts-strip')).body.team_certs;
    expect(after.expired - before.expired).toBe(1);
    expect(after.soon - before.soon).toBe(1);
    expect(after.lead_days).toBeGreaterThanOrEqual(0);
    const mine = await plain.api.call('get', '/dashboard/alerts-strip');
    expect(mine.status).toBe(200);
    expect(mine.body.team_certs).toBeNull();
  });
});
