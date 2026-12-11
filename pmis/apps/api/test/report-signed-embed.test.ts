import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { addAssignment, actor, newRole, type Actor } from './wf-helpers';

/**
 * Signed embeds for the executive portal (H-16, P1-12; contract 0.15.10144, migration 10144): the rule-3
 * replacement for the refused public link. An embed is a signed, revocable, expiring envelope for one saved-view
 * report, read-only and row-restricted per viewer; opening needs a session and the data is the opener's own.
 * The suite puts the reports.embed setting back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;

const BASE = { enabled: true, default_days: 90, max_days: 365, max_embeds_per_user: 20, max_views_default: 1000, roles_allowed_to_create: [] as string[], notify_admin_on_create: true, notify_creator_on_first_open: true };
const OFF = { ...BASE, enabled: false };
const MISSING = '00000000-0000-4000-8000-000000000000';

const setCfg = (cfg: unknown) =>
  db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.embed'`, [JSON.stringify(cfg)]);

const sign = (handle: string, secret: string) =>
  createHmac('sha256', Buffer.from(secret, 'hex')).update(handle).digest('hex');

/** A creator holding reports.view in region 5, with a named role that may create embeds. */
const makeCreator = async (): Promise<{ creator: Actor; roleCode: string }> => {
  const creator = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
  const roleId = await newRole(db);
  const roleCode = (await db.query(`SELECT code FROM roles WHERE id = $1`, [roleId])).rows[0].code as string;
  await addAssignment(db, creator.user.id, { roleId, regions: [5], modules: ['reports'] });
  await setCfg({ ...BASE, roles_allowed_to_create: [roleCode] });
  return { creator, roleCode };
};

const makeView = async (ownerId: string, name: string): Promise<string> => {
  const view = await db.query(
    `INSERT INTO saved_views (owner_id, screen_key, name, filters, columns, created_by, updated_by)
     VALUES ($1, 'register-issues', $2, '{}'::jsonb, '{}'::jsonb, $1, $1) RETURNING id`,
    [ownerId, name],
  );
  return view.rows[0].id as string;
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await setCfg(BASE);
});

afterAll(async () => {
  await db.query(`DELETE FROM report_embed_opens`).catch(() => undefined);
  await db.query(`DELETE FROM report_embeds`).catch(() => undefined);
  await db.query(`DELETE FROM saved_views WHERE screen_key = 'register-issues' AND name LIKE 'Embed test%'`).catch(() => undefined);
  await setCfg(OFF).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('signed embeds (10144)', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/reports/embeds')).status).toBe(401);
    expect((await new Api(app).raw('get', `/embed/reports/${'a'.repeat(32)}.${'b'.repeat(64)}`)).status).toBe(401);
  });

  it('creates an embed and opens it as the viewer; the token is shown once and never listed', async () => {
    const { creator } = await makeCreator();
    const viewId = await makeView(creator.user.id, 'Embed test weekly');
    const made = await creator.api.call('post', '/reports/embeds', {
      report_view_id: viewId, label: 'Executive weekly', days: 30, reason: 'weekly portal link',
    });
    expect(made.status).toBe(200);
    const token = made.body.token as string;
    expect(token).toMatch(/^[0-9a-f]{32}\.[0-9a-f]{64}$/);
    expect(made.body.path).toBe(`/embed/reports/${token}`);
    const list = await creator.api.call('get', '/reports/embeds');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).not.toHaveProperty('token');
    expect(list.body.items[0]).not.toHaveProperty('secret');
    expect(list.body.items[0].report_view_id).toBe(viewId);

    const viewer = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const open = await viewer.api.call('get', `/embed/reports/${token}`);
    expect(open.status).toBe(200);
    expect(open.body.report_view_id).toBe(viewId);
    expect(open.body.row_scope.viewer_regions).toContain(5);
    const embedId = list.body.items[0].id as string;
    const opens = await db.query(`SELECT count(*)::int AS n FROM report_embed_opens WHERE embed_id = $1`, [embedId]);
    expect(opens.rows[0].n).toBe(1);
    const row = await db.query(`SELECT addr_hash FROM report_embed_opens WHERE embed_id = $1`, [embedId]);
    const addrHash = row.rows[0].addr_hash as string;
    expect([
      createHash('sha256').update('127.0.0.1').digest('hex'),
      createHash('sha256').update('::ffff:127.0.0.1').digest('hex'),
    ]).toContain(addrHash);
  });

  it('a tampered token answers 404 and a revoked embed answers 410', async () => {
    const { creator } = await makeCreator();
    const viewId = await makeView(creator.user.id, 'Embed test tamper');
    const made = await creator.api.call('post', '/reports/embeds', {
      report_view_id: viewId, reason: 'tamper case',
    });
    expect(made.status).toBe(200);
    const token = made.body.token as string;
    const [handle] = token.split('.');
    const viewer = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const tampered = await viewer.api.call('get', `/embed/reports/${handle}.${'0'.repeat(64)}`);
    expect(tampered.status).toBe(404);
    const revoked = await creator.api.call('post', `/reports/embeds/${made.body.id}/revoke`, { reason: 'no longer needed' });
    expect(revoked.status).toBe(200);
    const gone = await viewer.api.call('get', `/embed/reports/${token}`);
    expect(gone.status).toBe(410);
  });

  it('a viewer outside the embed row scope cannot open it', async () => {
    const { creator } = await makeCreator();
    const viewId = await makeView(creator.user.id, 'Embed test scoped');
    const made = await creator.api.call('post', '/reports/embeds', {
      report_view_id: viewId, row_scope: { region_id: 5 }, reason: 'region scoped',
    });
    expect(made.status).toBe(200);
    const outsider = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [7], modules: null });
    const open = await outsider.api.call('get', `/embed/reports/${made.body.token}`);
    expect(open.status).toBe(404);
  });

  it('creation refuses while the switch is off, and while no named role allows it', async () => {
    const { creator } = await makeCreator();
    await setCfg(OFF);
    const off = await creator.api.call('post', '/reports/embeds', {
      report_view_id: MISSING, reason: 'switch off',
    });
    expect(off.status).toBe(403);
    await setCfg({ ...BASE, roles_allowed_to_create: [] });
    const nobody = await creator.api.call('post', '/reports/embeds', {
      report_view_id: MISSING, reason: 'nobody named',
    });
    expect(nobody.status).toBe(403);
  });

  it('the signature is verified against the stored secret (a token minted with another secret fails)', async () => {
    const { creator } = await makeCreator();
    const viewId = await makeView(creator.user.id, 'Embed test secret');
    const handle = randomBytes(16).toString('hex');
    const secret = randomBytes(32).toString('hex');
    const forged = `${handle}.${sign(handle, randomBytes(32).toString('hex'))}`;
    await db.query('BEGIN');
    await beginAs(db, creator.user.id);
    await db.query(`SELECT report_embed_create($1::jsonb, 'door mint')`, [JSON.stringify({
      report_view_id: viewId, label: '', params: {}, row_scope: {}, days: 30, max_views: null,
      token: `${handle}.${sign(handle, secret)}`, secret,
    })]);
    await db.query('COMMIT');
    const viewer = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    expect((await viewer.api.call('get', `/embed/reports/${forged}`)).status).toBe(404);
    const ok = await viewer.api.call('get', `/embed/reports/${handle}.${sign(handle, secret)}`);
    expect(ok.status).toBe(200);
  });
});
