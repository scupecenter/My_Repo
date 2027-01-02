import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.614 (migration 1872): an expiring read-only link to a saved report, behind a switch that is OFF by default. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"enabled": false, "days": 3}'::jsonb WHERE key = 'reports.public_share'`);
  await db.end();
});

const open = (path: string) => request(app.getHttpServer()).get(`${API}${path}`);

describe('report public share', () => {
  it('is OFF by default: no link can be made, any secret answers 404, and only an admin can switch it on (a reason, 1 to 14 days)', async () => {
    const u = await actor(app, db, { grants: [['procurement', 'view']] });
    const got = await u.api.call('get', '/settings/reports/public-share');
    expect(got.status).toBe(200);
    expect(got.body.enabled).toBe(false);
    expect(got.body.days).toBe(3);
    expect(got.body.can_edit).toBe(false);
    expect((await u.api.call('put', '/settings/reports/public-share', { enabled: true, days: 2, reason: 'No right' }, { 'If-Match': `"${got.body.version}"` })).status).toBe(403);
    expect((await u.api.call('post', '/reports/procurement_status/share', {})).status).toBe(403);
    expect((await open(`/public/reports/${'A'.repeat(43)}`)).status).toBe(404);
    const a = await plainAdmin(app, db);
    const mine = await a.api.call('get', '/settings/reports/public-share');
    expect((await a.api.call('put', '/settings/reports/public-share', { enabled: true, days: 30, reason: 'Too long' }, { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
    expect((await a.api.call('put', '/settings/reports/public-share', { enabled: true, days: 2 }, { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
  });

  it('ON: makes a link to the saved figures; it opens with no sign-in, never from a wrong secret; the maker revokes it; an expired link and a switch turned OFF answer 404', async () => {
    const a = await plainAdmin(app, db);
    const cur = await a.api.call('get', '/settings/reports/public-share');
    const on = await a.api.call('put', '/settings/reports/public-share', { enabled: true, days: 2, reason: 'Share a status with the client' }, { 'If-Match': `"${cur.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.days).toBe(2);

    const maker = await actor(app, db, { grants: [['procurement', 'view']] });
    const other = await actor(app, db, { grants: [['procurement', 'view']] });
    const made = await maker.api.call('post', '/reports/procurement_status/share', {});
    expect(made.status).toBe(201);
    expect(made.body.path).toMatch(/^\/public\/reports\/[A-Za-z0-9_-]{43}$/);
    const days = (Date.parse(made.body.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(1.9);
    expect(days).toBeLessThan(2.1);

    const res = await open(made.body.path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.text).toContain('Read-only copy');
    expect((await open(`/public/reports/${'B'.repeat(43)}`)).status).toBe(404);
    expect((await open('/public/reports/short')).status).toBe(404);

    // the secret is stored only as a hash
    const stored = await db.query(`SELECT token_hash, open_count FROM report_shares WHERE id = $1`, [made.body.id]);
    expect(stored.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(made.body.path).not.toContain(stored.rows[0].token_hash);
    expect(stored.rows[0].open_count).toBe(1);

    // the list: the maker sees theirs without a secret; another person does not see it and cannot revoke it
    const mine = await maker.api.call('get', '/reports/shares');
    const row = mine.body.items.find((s: { id: string }) => s.id === made.body.id);
    expect(row.state).toBe('live');
    expect(JSON.stringify(row)).not.toContain(made.body.path.split('/').pop());
    expect((await other.api.call('get', '/reports/shares')).body.items.find((s: { id: string }) => s.id === made.body.id)).toBeUndefined();
    expect((await other.api.call('delete', `/reports/shares/${made.body.id}`)).status).toBe(404);
    expect((await open(made.body.path)).status).toBe(200);

    expect((await maker.api.call('delete', `/reports/shares/${made.body.id}`)).status).toBe(204);
    expect((await open(made.body.path)).status).toBe(404);

    // expiry
    const second = await maker.api.call('post', '/reports/procurement_status/share', {});
    expect((await open(second.body.path)).status).toBe(200);
    await db.query(`UPDATE report_shares SET expires_at = now() - interval '1 minute' WHERE id = $1`, [second.body.id]);
    expect((await open(second.body.path)).status).toBe(404);
    expect((await maker.api.call('get', '/reports/shares')).body.items.find((s: { id: string }) => s.id === second.body.id).state).toBe('expired');

    // switching OFF closes every link at once
    const third = await maker.api.call('post', '/reports/procurement_status/share', {});
    expect((await open(third.body.path)).status).toBe(200);
    const now = await a.api.call('get', '/settings/reports/public-share');
    const off = await a.api.call('put', '/settings/reports/public-share', { enabled: false, days: 2, reason: 'Stop sharing' }, { 'If-Match': `"${now.body.version}"` });
    expect(off.status).toBe(200);
    expect((await open(third.body.path)).status).toBe(404);
    expect((await maker.api.call('post', '/reports/procurement_status/share', {})).status).toBe(403);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action IN ('reports_public_share_update', 'report_share_create', 'report_share_revoke')`);
    expect(audit.rows.length).toBeGreaterThanOrEqual(3);
  });
});
