import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogsService } from '../src/logs/logs.service';
import { MasterExportService } from '../src/exports/master-export.service';
import { sleep, startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * U-07 (contract 0.15.4231): the one export door. `POST /exports {kind, format?, params?}` starts any kind of the registry
 * (`GET /exports/kinds`); async jobs land in `document_export_jobs`, list through `GET /exports` (own rows only) and download
 * through the one route `GET /exports/{id}/download`, which keeps the per-kind owner rule. The lock key `disable_export`
 * refuses start and download. The existing per-feature endpoints are unchanged (covered by their own suites).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let exporter: Actor;
let stranger: Actor;

const EXPORTER: [string, string][] = [['sites', 'view'], ['sites', 'export']];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  exporter = await actor(app, db, { level: 'view', grants: EXPORTER, regions: [7], modules: null });
  stranger = await actor(app, db, { level: 'view', grants: EXPORTER, regions: [7], modules: null });
  await makeSite(db, 7);
  await db.query(`UPDATE settings SET value = '{"block_public_sharing": false, "disable_export": false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.locks'`);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"block_public_sharing": false, "disable_export": false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.locks'`).catch(() => undefined);
  await app.get(MasterExportService).idle();
  await app.get(LogsService).idle();
  await db.end();
  await app.close();
});

const setExportLock = (on: boolean) =>
  db.query(`UPDATE settings SET value = jsonb_build_object('block_public_sharing', false, 'disable_export', $1::boolean), updated_by = NULL, updated_at = now() WHERE key = 'security.locks'`, [on]);

async function finished(id: string): Promise<Record<string, any>> {
  await app.get(MasterExportService).idle();
  await app.get(LogsService).idle();
  for (let i = 0; i < 100; i++) {
    const list = await exporter.api.call('get', '/exports');
    expect(list.status).toBe(200);
    const e = list.body.items.find((x: { id: string }) => x.id === id);
    if (e && (e.status === 'done' || e.status === 'failed')) return e;
    await sleep(100);
  }
  throw new Error('the export did not finish');
}

describe('GET /exports/kinds', () => {
  it('serves the registry to any signed-in user', async () => {
    const r = await exporter.api.call('get', '/exports/kinds');
    expect(r.status).toBe(200);
    const keys = r.body.items.map((k: { key: string }) => k.key);
    for (const k of ['master', 'weekly_pack', 'site_pack', 'zip', 'media', 'audit_log', 'security_log', 'dashboard', 'daily_plan', 'error_report', 'announcement_answers']) expect(keys).toContain(k);
    const master = r.body.items.find((k: { key: string }) => k.key === 'master');
    expect(master).toMatchObject({ mode: 'async', job_kind: 'master_export' });
    expect(master.label_ar).toBeTruthy();
  });
});

describe('POST /exports', () => {
  it('refuses an unknown kind with 422', async () => {
    const r = await exporter.api.call('post', '/exports', { kind: 'nope' });
    expect(r.status).toBe(422);
    expect(r.body.errors?.[0]?.path).toBe('/kind');
  });

  it('starts a Master export (202 job in document_export_jobs) and lists it across kinds', async () => {
    const start = await exporter.api.call('post', '/exports', { kind: 'master', params: { parts: ['sites'] } });
    expect(start.status, JSON.stringify(start.body)).toBe(202);
    expect(start.body.kind).toBe('master_export');
    const row = await db.query(`SELECT scope ->> 'kind' AS kind, requested_by::text FROM document_export_jobs WHERE id = $1`, [start.body.id]);
    expect(row.rows[0]).toMatchObject({ kind: 'master_export', requested_by: exporter.user.id });
    const done = await finished(start.body.id);
    expect(done.status).toBe('done');
    expect(done.kind).toBe('master');
    expect(done.result.download_path).toBe(`/exports/${start.body.id}/download`);

    // the unified download: the requester gets the file, a stranger and even an admin get 404 (the Master rule is requester-only, unchanged)
    const own = await exporter.api.call('get', `/exports/${start.body.id}/download`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(own.status).toBe(200);
    expect(String(own.headers['content-disposition'])).toContain('attachment');
    expect((own.body as Buffer).length).toBeGreaterThan(0);
    expect((await stranger.api.call('get', `/exports/${start.body.id}/download`)).status).toBe(404);
    expect((await admin.api.call('get', `/exports/${start.body.id}/download`)).status).toBe(404);
  });

  it('starts an audit-log export through the same door (params are the kind’s own body)', async () => {
    const start = await admin.api.call('post', '/exports', { kind: 'audit_log', params: {} });
    expect(start.status, JSON.stringify(start.body)).toBe(202);
    expect(start.body.kind).toBe('audit_export');
    await app.get(LogsService).idle();
    const row = await db.query(`SELECT status, error FROM document_export_jobs WHERE id = $1`, [start.body.id]);
    expect(row.rows[0].status, JSON.stringify(row.rows[0].error)).toBe('done');
    const own = await admin.api.call('get', `/exports/${start.body.id}/download`);
    expect(own.status).toBe(200);
  });

  it('a sync kind answers with the file (dashboard)', async () => {
    const r = await admin.api.call('post', '/exports', { kind: 'dashboard', params: {} }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(String(r.headers['content-disposition'])).toContain('attachment');
    expect((r.body as Buffer).length).toBeGreaterThan(0);
  });

  it('validates the params a sync kind needs (error_report)', async () => {
    const r = await admin.api.call('post', '/exports', { kind: 'error_report', params: {} });
    expect(r.status).toBe(422);
    expect(r.body.errors?.[0]?.path).toBe('/params/run_id');
  });

  it('the disable_export lock refuses start and download through the door', async () => {
    const start = await exporter.api.call('post', '/exports', { kind: 'master', params: { parts: ['sites'] } });
    expect(start.status).toBe(202);
    await setExportLock(true);
    try {
      const refused = await exporter.api.call('post', '/exports', { kind: 'master', params: { parts: ['sites'] } });
      expect(refused.status).toBe(403);
      expect(refused.body.errors?.[0]?.code).toBe('export_locked');
      const dl = await exporter.api.call('get', `/exports/${start.body.id}/download`);
      expect(dl.status).toBe(403);
      expect(dl.body.errors?.[0]?.code).toBe('export_locked');
    } finally {
      await setExportLock(false);
    }
  });
});

describe('GET /exports/{id}/download dispatch', () => {
  it('routes each job kind to its own service (a queued job answers 409), unknown kinds 404', async () => {
    for (const kind of ['zip_export', 'media_export', 'audit_export', 'security_export']) {
      const id = randomUUID();
      await db.query(`INSERT INTO document_export_jobs (id, requested_by, scope, status) VALUES ($1, $2, $3::jsonb, 'queued')`, [id, admin.user.id, JSON.stringify({ kind })]);
      const r = await admin.api.call('get', `/exports/${id}/download`);
      expect(r.status, `${kind}: ${JSON.stringify(r.body)}`).toBe(409);
      expect(r.body.code ?? r.body.title).toBeTruthy();
    }
    expect((await admin.api.call('get', `/exports/${randomUUID()}/download`)).status).toBe(404);
    expect((await admin.api.call('get', '/exports/not-a-uuid/download')).status).toBe(404);
  });

  it('GET /exports lists only the caller’s own jobs', async () => {
    const mine = await exporter.api.call('get', '/exports');
    expect(mine.status).toBe(200);
    for (const j of mine.body.items) {
      const row = await db.query(`SELECT requested_by::text FROM document_export_jobs WHERE id = $1`, [j.id]);
      expect(row.rows[0].requested_by).toBe(exporter.user.id);
    }
    const filtered = await exporter.api.call('get', '/exports?kind=zip');
    expect(filtered.status).toBe(200);
    for (const j of filtered.body.items) expect(j.kind).toBe('zip');
  });
});
