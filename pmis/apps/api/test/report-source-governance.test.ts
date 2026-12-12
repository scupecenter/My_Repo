import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import {
  buildLineage,
  lineageProblem,
  lineageSources,
  type LineageDefinition,
} from '../src/reports/report-lineage.build';

/**
 * Migration 10321 (C1-14): source index governance — freshness, quality,
 * certified reports, lineage. The pure lineage builder is covered without
 * a database; the HTTP surface runs against the test database (advisory
 * lock 770321 serialises this file against the other report suites).
 */
const def: LineageDefinition = {
  report_key: 'c1-14-test-report',
  columns: [
    { name: 'site', source_key: 'src_sites', source_column: 'name' },
    { name: 'progress', source_key: 'src_tasks', source_column: 'progress_pct', transform: 'avg(progress_pct)' },
  ],
};

describe('buildLineage', () => {
  it('builds source -> column -> report, with a transform node in between', () => {
    const g = buildLineage(def, null);
    expect(g.nodes.map((n) => n.id)).toEqual([
      'report:c1-14-test-report',
      'source:src_sites', 'column:src_sites:name',
      'source:src_tasks', 'column:src_tasks:progress_pct', 'transform:src_tasks:progress',
    ]);
    expect(g.edges).toContainEqual({ from: 'column:src_tasks:progress_pct', to: 'transform:src_tasks:progress' });
    expect(g.edges).toContainEqual({ from: 'transform:src_tasks:progress', to: 'report:c1-14-test-report' });
    expect(g.edges).toContainEqual({ from: 'column:src_sites:name', to: 'report:c1-14-test-report' });
  });
  it('prunes branches the caller may not see', () => {
    const g = buildLineage(def, ['src_sites']);
    expect(g.nodes.map((n) => n.id)).toEqual(['report:c1-14-test-report', 'source:src_sites', 'column:src_sites:name']);
    expect(g.edges).toEqual([
      { from: 'source:src_sites', to: 'column:src_sites:name' },
      { from: 'column:src_sites:name', to: 'report:c1-14-test-report' },
    ]);
  });
  it('is empty when nothing is visible', () => {
    expect(buildLineage(def, [])).toEqual({ nodes: [], edges: [] });
  });
  it('lists the sources in first-use order and validates definitions', () => {
    expect(lineageSources(def)).toEqual(['src_sites', 'src_tasks']);
    expect(lineageProblem(def)).toBeNull();
    expect(lineageProblem({ report_key: 'x', columns: [{ name: 'a', source_key: 'sites', source_column: 'name' }] })).toMatch(/source key/);
    expect(lineageProblem({ report_key: 'x', columns: [] })).toMatch(/at least one column/);
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770321)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770321)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/reports/source-index';

describe('source index routes (10321)', () => {
  it('reads the settings defaults and lists the index', async () => {
    const cfg = await admin.api.call('get', `${PATH}/settings`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.stale_days).toBe(30);
    expect(cfg.body.certification_duration_days).toBe(180);
    expect(cfg.body.certification_review_warning_days).toBe(14);
    const idx = await admin.api.call('get', PATH);
    expect(idx.status).toBe(200);
    expect(Array.isArray(idx.body.sources)).toBe(true);
  });

  it('refreshes a real source and refuses an unknown one', async () => {
    const ok = await admin.api.call('post', `${PATH}/src_sites/refresh`, { body: {} });
    expect(ok.status).toBe(200);
    expect(ok.body.source_key).toBe('src_sites');
    expect(ok.body.count_available).toBe(true);
    expect(typeof ok.body.row_count).toBe('number');
    const bad = await admin.api.call('post', `${PATH}/src_nope/refresh`, { body: {} });
    expect(bad.status).toBe(404);
  });

  it('certifies a report end to end: request -> grant -> revoke, with a log', async () => {
    const key = 'c1-14-test-report';
    const req = await admin.api.call('post', `${PATH}/certifications/${key}/request`, { body: { note: 'please review' } });
    expect(req.status).toBe(200);
    expect(req.body.status).toBe('requested');
    const grant = await admin.api.call('post', `${PATH}/certifications/${key}/grant`, {
      body: { note: 'approved', reason: 'C1-14 test: certified.' },
    });
    expect(grant.status).toBe(200);
    expect(grant.body.status).toBe('certified');
    expect(grant.body.certified).toBe(true);
    expect(typeof grant.body.expires_at).toBe('string');
    const clash = await admin.api.call('post', `${PATH}/certifications/${key}/request`, { body: {} });
    expect(clash.status).toBe(409);
    const revoke = await admin.api.call('post', `${PATH}/certifications/${key}/revoke`, {
      body: { note: 'definition changed', reason: 'C1-14 test: revoked.' },
    });
    expect(revoke.status).toBe(200);
    expect(revoke.body.status).toBe('revoked');
    expect(revoke.body.log.map((l: { action: string }) => l.action)).toEqual(['revoked', 'certified', 'requested']);
  });

  it('stores a lineage snapshot and prunes it to the visible sources', async () => {
    const key = 'c1-14-test-report';
    const save = await admin.api.call('post', `${PATH}/lineage/${key}/snapshot`, {
      body: { run_id: 'run-1', definition: def },
    });
    expect(save.status).toBe(200);
    const full = await admin.api.call('get', `${PATH}/lineage/${key}`);
    expect(full.status).toBe(200);
    expect(full.body.snapshot).toBe(true);
    expect(full.body.nodes).toHaveLength(6);
    const pruned = await admin.api.call('get', `${PATH}/lineage/${key}?visible=src_sites`);
    expect(pruned.body.nodes.map((n: { id: string }) => n.id)).toEqual([
      'report:c1-14-test-report', 'source:src_sites', 'column:src_sites:name',
    ]);
  });
});
