import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, TEST_STORAGE_DIR, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { resolveStorageVariant, storageDriverProblems } from '../src/settings/storage-driver.service';

/**
 * Migration 9637 (settings-completeness audit P15 gap #13), integrated into #3898: storage driver change
 * requests. Settings > Data > Storage (12322) is the only S3 source, so the API shows the effective driver,
 * bucket and key status (set or not set, never the values) and records validated change requests for the
 * governed switch; nothing here flips the
 * driver at runtime. The suite runs in its own database (TEST_DATABASE_URL_SDR): it files requests and marks them
 * applied, which no other suite may meet. The test app boots with local-disk storage (TEST_STORAGE_DIR).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;        // a System Admin with step-up
let admin2: Actor;       // a second System Admin with step-up (not the requester)
let adminNoStep: Actor;  // a System Admin without step-up
let plain: Actor;        // a user with the Sites module only

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SDR as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SDR });
  await db.connect();
  admin = await plainAdmin(app, db);
  admin2 = await plainAdmin(app, db);
  adminNoStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

let mark = 0;
const audit = (action: string) =>
  q<{ entity_id: string; before: unknown; after: unknown; reason: string; actor_id: string }>(db,
    'SELECT entity_id, before, after, reason, actor_id FROM audit_log WHERE action = $1 AND id > $2 ORDER BY id', [action, mark]);
const codes = (res: { body: { errors?: { path: string; code: string }[] } }): string[] =>
  (res.body.errors ?? []).map((e) => `${e.path}:${e.code}`);

const s3Target = { driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'pmis-docs', region: 'us-east-1', reason: 'Move the files to MinIO' };

describe('storage driver validation (storage-driver.service, no database)', () => {
  it('refuses a half-set S3 target, a bad endpoint and a bad bucket; accepts a full S3 target and a local target', () => {
    expect(storageDriverProblems({ driver: 's3', endpoint: 'http://minio.example.local:9000' }).map((p) => p.path)).toEqual(['/bucket']);
    expect(storageDriverProblems({ driver: 's3', bucket: 'pmis-docs' }).map((p) => p.path)).toEqual(['/endpoint']);
    expect(storageDriverProblems({ driver: 's3' }).map((p) => p.path)).toEqual(['/endpoint']);
    expect(storageDriverProblems({ driver: 's3', endpoint: 'not a url', bucket: 'pmis-docs' }).map((p) => p.path)).toEqual(['/endpoint']);
    expect(storageDriverProblems({ driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'Bad_Bucket!' }).map((p) => p.path)).toEqual(['/bucket']);
    expect(storageDriverProblems({ driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'pmis-docs', region: 'nowhere' }).map((p) => p.path)).toEqual(['/region']);
    expect(storageDriverProblems({ driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'pmis-docs', localDir: './storage' }).map((p) => p.path)).toEqual(['/local_dir']);
    expect(storageDriverProblems({ driver: 'local', bucket: 'pmis-docs' }).map((p) => p.path)).toEqual(['/bucket']);
    expect(storageDriverProblems({ driver: 'local', endpoint: 'http://minio.example.local:9000' }).map((p) => p.path)).toEqual(['/endpoint']);
    expect(storageDriverProblems({ driver: 's3', endpoint: 'http://minio.example.local:9000', bucket: 'pmis-docs', region: 'us-east-1' })).toEqual([]);
    expect(storageDriverProblems({ driver: 'local' })).toEqual([]);
    expect(storageDriverProblems({ driver: 'local', localDir: './storage' })).toEqual([]);
  });

  it('names the flavour of an endpoint for display only: MinIO, Amazon S3, another S3-compatible server, or local', () => {
    expect(resolveStorageVariant(null)).toBe('local');
    expect(resolveStorageVariant('http://minio.example.local:9000')).toBe('minio');
    expect(resolveStorageVariant('https://pmis-docs.s3.eu-west-1.amazonaws.com')).toBe('aws-s3');
    expect(resolveStorageVariant('https://objects.example.ly')).toBe('s3-compatible');
  });
});

describe('GET /settings/storage-driver', () => {
  it('a System Admin reads the effective driver: local disk, keys not set, configured from Settings/local; a plain user gets 403, nobody signed in gets 401', async () => {
    expect((await plain.api.call('get', '/settings/storage-driver')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/storage-driver');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      driver: 'local', variant: 'local', endpoint: null, bucket: null, region: null,
      local_dir: TEST_STORAGE_DIR, access_key_set: false, secret_key_set: false,
      configured_from: 'local', switchable_at_runtime: true, valid: true, problems: [],
    });
    expect(JSON.stringify(res.body)).not.toContain('S3_SECRET');
    expect((await new Api(app).raw('get', '/settings/storage-driver')).status).toBe(401);
  });
});

describe('POST /settings/storage-driver/requests', () => {
  it('refuses a half-set S3 target, S3 fields on a local target and a missing reason, with the field that is wrong', async () => {
    const bad = await admin.api.call('post', '/settings/storage-driver/requests', { ...s3Target, bucket: undefined });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/bucket:invalid']);
    const localBad = await admin.api.call('post', '/settings/storage-driver/requests', { driver: 'local', bucket: 'pmis-docs', reason: 'Back to disk' });
    expect(localBad.status).toBe(422);
    expect(codes(localBad)).toEqual(['/bucket:invalid']);
    const noReason = await admin.api.call('post', '/settings/storage-driver/requests', { ...s3Target, reason: 'x' });
    expect(noReason.status).toBe(422);
    expect(codes(noReason)).toEqual(['/reason:too_small']);
    expect((await q(db, 'SELECT 1 FROM storage_driver_change_requests'))).toHaveLength(0);
  });

  it('refuses a plain user and an admin without step-up', async () => {
    expect((await plain.api.call('post', '/settings/storage-driver/requests', s3Target)).status).toBe(403);
    const ns = await adminNoStep.api.call('post', '/settings/storage-driver/requests', s3Target);
    expect(ns.status).toBe(401);
    expect(ns.body.code).toBe('step_up_required');
    expect((await q(db, 'SELECT 1 FROM storage_driver_change_requests'))).toHaveLength(0);
  });

  it('files a validated request, audited, and refuses a second pending request until the first is gone', async () => {
    mark = Number((await q<{ m: string }>(db, 'SELECT coalesce(max(id), 0) AS m FROM audit_log'))[0]!.m);
    const res = await admin.api.call('post', '/settings/storage-driver/requests', s3Target);
    expect(res.status).toBe(201);
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    const rows = await audit('storage_driver_requested');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity_id: res.body.id, actor_id: admin.user.id, reason: 'Move the files to MinIO' });
    expect(rows[0]!.after).toMatchObject({ requested_driver: 's3', bucket: 'pmis-docs' });
    const second = await admin2.api.call('post', '/settings/storage-driver/requests', { driver: 'local', reason: 'Back to disk' });
    expect(second.status).toBe(422);
    expect(codes(second)).toEqual(['/driver:invalid']);
    const list = await admin.api.call('get', '/settings/storage-driver/requests');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ requested_driver: 's3', bucket: 'pmis-docs', status: 'pending', requester_name: expect.any(String) });
    expect(list.body[0].row_version).toBe(1);
    // The request changes nothing about the running driver: it still reads local disk.
    expect((await admin.api.call('get', '/settings/storage-driver')).body.driver).toBe('local');
    const wd = await admin.api.call('post', `/settings/storage-driver/requests/${res.body.id as string}/withdraw`, { reason: 'Filed for the test only' });
    expect(wd.status).toBe(200);
  });
});

describe('withdraw and mark-applied', () => {
  it('a System Admin who is not the requester withdraws a pending request, and a plain user may not; a withdrawn request cannot be withdrawn again', async () => {
    const created = await admin.api.call('post', '/settings/storage-driver/requests', s3Target);
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await plain.api.call('post', `/settings/storage-driver/requests/${id}/withdraw`, {})).status).toBe(403);
    const res = await admin2.api.call('post', `/settings/storage-driver/requests/${id}/withdraw`, { reason: 'Staying on disk for now' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const again = await admin.api.call('post', `/settings/storage-driver/requests/${id}/withdraw`, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('invalid_transition');
    const gone = await admin.api.call('get', '/settings/storage-driver/requests?status=pending');
    expect(gone.body).toHaveLength(0);
  });

  it('a System Admin other than the requester marks a pending request applied, with If-Match; the requester may not, and a stale version is refused', async () => {
    const created = await admin.api.call('post', '/settings/storage-driver/requests', s3Target);
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const own = await admin.api.call('post', `/settings/storage-driver/requests/${id}/mark-applied`, { reason: 'Switch applied' }, { 'If-Match': '"1"' });
    expect(own.status).toBe(409);
    expect(own.body.code).toBe('invalid_transition');
    const stale = await admin2.api.call('post', `/settings/storage-driver/requests/${id}/mark-applied`, { reason: 'Switch applied' }, { 'If-Match': '"99"' });
    expect(stale.status).toBe(412);
    expect(stale.body.code).toBe('precondition_failed');
    mark = Number((await q<{ m: string }>(db, 'SELECT coalesce(max(id), 0) AS m FROM audit_log'))[0]!.m);
    const res = await admin2.api.call('post', `/settings/storage-driver/requests/${id}/mark-applied`, { reason: 'Switch made in Settings and objects migrated' }, { 'If-Match': '"1"' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, status: 'applied', row_version: 2 });
    expect(res.headers.etag).toBe('"2"');
    const rows = await audit('storage_driver_applied');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity_id: id, actor_id: admin2.user.id });
    const done = await admin.api.call('get', '/settings/storage-driver/requests?status=applied');
    expect(done.body).toHaveLength(1);
    expect(done.body[0]).toMatchObject({ id, status: 'applied', applier_name: expect.any(String) });
    // Marking applied records the governed switch step only; it does not flip the driver by itself.
    expect((await admin.api.call('get', '/settings/storage-driver')).body.driver).toBe('local');
  });
});
