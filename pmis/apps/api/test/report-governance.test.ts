import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';
import {
  GOVERNANCE_DEFAULTS, canTransition, definitionDiff, qualitySummary,
} from '../src/reports/report-governance.rules';

/** Migration 11711: definition versioning, approval workflow, quality monitor. */
describe('report governance rules (11711)', () => {
  it('the approval workflow only allows its transitions', () => {
    expect(canTransition('draft', 'in_review')).toBe(true);
    expect(canTransition('in_review', 'approved')).toBe(true);
    expect(canTransition('in_review', 'rejected')).toBe(true);
    expect(canTransition('approved', 'superseded')).toBe(true);
    expect(canTransition('draft', 'approved')).toBe(false);
    expect(canTransition('approved', 'draft')).toBe(false);
  });
  it('diffs definitions by key', () => {
    expect(definitionDiff({ a: 1, b: 2, c: 3 }, { a: 1, b: 9, d: 4 })).toEqual({
      added: ['d'], removed: ['c'], changed: [{ key: 'b', before: 2, after: 9 }],
    });
  });
  it('summarises quality history with flapping, critical and stale alerts', () => {
    const now = Date.parse('2026-12-13T00:00:00Z');
    const s = qualitySummary([
      { status: 'ok', measured_at: '2026-12-01T00:00:00Z' },
      { status: 'warning', measured_at: '2026-12-02T00:00:00Z' },
      { status: 'ok', measured_at: '2026-12-03T00:00:00Z' },
      { status: 'critical', measured_at: '2026-12-04T00:00:00Z' },
    ], GOVERNANCE_DEFAULTS, now);
    expect(s).toMatchObject({ current: 'critical', changes: 3, flapping: true, critical_since: '2026-12-04T00:00:00Z' });
    expect(s.alerts).toEqual(['critical', 'flapping']);
    expect(qualitySummary([], GOVERNANCE_DEFAULTS, now).alerts).toEqual(['no_history']);
    expect(GOVERNANCE_DEFAULTS.require_approved_for_certification).toBe(false);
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
afterAll(async () => { await db.end(); await app.close(); });

describe('report governance API (11711)', () => {
  it('versions a definition through approval, supersede, diff and rollback', async () => {
    const key = `gov-test-${Date.now()}`;
    const v1 = await admin.api.call('post', `/reports/source-index/versions/${key}`, { definition: { columns: ['site'], group_by: 'state' } });
    expect(v1.status).toBe(201);
    expect(v1.body).toMatchObject({ version: 1, status: 'draft' });
    // Same definition again: no new version.
    const again = await admin.api.call('post', `/reports/source-index/versions/${key}`, { definition: { columns: ['site'], group_by: 'state' } });
    expect(again.body.version).toBe(1);
    expect([409, 422]).toContain((await admin.api.call('post', `/reports/source-index/version/${v1.body.id}/approve`, { reason: 'too soon' })).status);
    expect((await admin.api.call('post', `/reports/source-index/version/${v1.body.id}/submit`, {})).body.status).toBe('in_review');
    const approved = await admin.api.call('post', `/reports/source-index/version/${v1.body.id}/approve`, { reason: 'reviewed and correct' });
    expect(approved.body.status).toBe('approved');
    const v2 = await admin.api.call('post', `/reports/source-index/versions/${key}`, { definition: { columns: ['site', 'region'], group_by: 'region' } });
    expect(v2.body.version).toBe(2);
    await admin.api.call('post', `/reports/source-index/version/${v2.body.id}/submit`, {});
    await admin.api.call('post', `/reports/source-index/version/${v2.body.id}/approve`, { reason: 'second version reviewed' });
    const list = await admin.api.call('get', `/reports/source-index/versions/${key}`);
    expect(list.body.approved_version).toBe(2);
    expect(list.body.items.find((v: { version: number }) => v.version === 1).status).toBe('superseded');
    const diff = await admin.api.call('get', `/reports/source-index/versions/${key}/diff?from=1&to=2`);
    expect(diff.body.changed.map((c: { key: string }) => c.key)).toEqual(['columns', 'group_by']);
    const rolled = await admin.api.call('post', `/reports/source-index/versions/${key}/rollback`, { version: 1, reason: 'region grouping was wrong' });
    expect(rolled.body).toMatchObject({ version: 3, status: 'draft' });
    expect(rolled.body.definition.group_by).toBe('state');
    expect(list.body.published_version).toBe(2);
    expect(list.body.items.find((v: { version: number }) => v.version === 2).published).toBe(true);
    // 8422: certification binds to the exact published version, then goes
    // stale when a newer version is published.
    expect((await admin.api.call('post', `/reports/source-index/certifications/${key}/request`, {})).status).toBe(201);
    const granted = await admin.api.call('post', `/reports/source-index/certifications/${key}/grant`, { reason: 'certify published version' });
    expect(granted.status).toBe(201);
    expect(granted.body).toMatchObject({ certified: true, certified_version: 2, certification_stale: false });
    await admin.api.call('post', `/reports/source-index/version/${rolled.body.id}/submit`, {});
    await admin.api.call('post', `/reports/source-index/version/${rolled.body.id}/approve`, { reason: 'publish rollback' });
    const cert = await admin.api.call('get', `/reports/source-index/certifications/${key}`);
    expect(cert.body).toMatchObject({ certified_version: 2, approved_version: 3, certification_stale: true });
  });

  it('governance settings are full and the quality monitor answers', async () => {
    const s = await admin.api.call('get', '/reports/source-index/governance/settings');
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ versioning_enabled: true, quality_monitor_enabled: true });
    const mon = await admin.api.call('get', '/reports/source-index/quality-monitor?days=30');
    expect(mon.status).toBe(200);
    expect(Array.isArray(mon.body.sources)).toBe(true);
  });
});
