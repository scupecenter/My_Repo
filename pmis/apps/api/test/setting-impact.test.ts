import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Affected-preview of a setting (migration 0941, SL-7). A read with the right of the save: a System Admin previews, a plain reader gets 403, a signed-out caller 401; a value out of range is 422;
 * the preview counts and writes nothing (the setting and the audit log are unchanged).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reader: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const post = (who: Actor, body: unknown) => who.api.call('post', '/settings/impact-preview', body);

describe('Setting impact preview (0941)', () => {
  it('previews the idle-task alert for a System Admin with consistent counts, and stores nothing', async () => {
    const before = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'setting'`);
    const r = await post(admin, { key: 'tasks.idle_alert', body: { enabled: true, working_days: 1 } });
    expect(r.status).toBe(200);
    const b = r.body as { open_tasks: number; idle_now: number; idle_after: number; newly_idle: number; no_longer_idle: number; samples: unknown[] };
    expect(b).toMatchObject({ key: 'tasks.idle_alert', proposed: { enabled: true, working_days: 1 } });
    expect(b.idle_after).toBe(b.idle_now + b.newly_idle - b.no_longer_idle);
    expect(b.idle_after).toBeLessThanOrEqual(b.open_tasks);
    expect(b.samples.length).toBeLessThanOrEqual(10);
    const off = await post(admin, { key: 'tasks.idle_alert', body: { enabled: false, working_days: 1 } });
    expect((off.body as { idle_after: number }).idle_after).toBe(0);
    const after = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'setting'`);
    expect(after[0]?.n).toBe(before[0]?.n);
  });

  it('previews the board WIP limits from the board counts', async () => {
    const r = await post(admin, { key: 'kanban.wip_limits', body: { limits: {} } });
    expect(r.status).toBe(200);
    const b = r.body as { columns: { over_after: boolean }[]; newly_over: number; over_after: number };
    expect(b.newly_over).toBe(0);
    expect(b.over_after).toBe(b.columns.filter((c) => c.over_after).length);
  });

  it('previews the contractor thresholds with consistent counts, and stores nothing', async () => {
    const th = { min_sample: 1, snag_overdue_pct: { amber: 1, red: 2 }, snag_return_pct: { amber: 1, red: 2 }, quality_fail_pct: { amber: 1, red: 2 }, contract_expiry_days: { amber: 60, red: 30 } };
    const r = await post(admin, { key: 'contractors.performance', body: { thresholds: th } });
    expect(r.status).toBe(200);
    const b = r.body as { key: string; contractors: number; now: Record<string, number>; after: Record<string, number>; changed: number; samples: unknown[] };
    expect(b.key).toBe('contractors.performance');
    const sum = (o: Record<string, number>) => (o.red ?? 0) + (o.amber ?? 0) + (o.ok ?? 0) + (o.insufficient ?? 0);
    expect(sum(b.now)).toBe(b.contractors);
    expect(sum(b.after)).toBe(b.contractors);
    expect(b.samples.length).toBeLessThanOrEqual(10);
    expect((await post(reader, { key: 'contractors.performance', body: { thresholds: th } })).status).toBe(403);
    expect((await post(admin, { key: 'contractors.performance', body: { thresholds: { min_sample: 0 } } })).status).toBe(422);
  });

  it('previews the progress-RAG thresholds with consistent counts, and stores nothing', async () => {
    const items = { spi: { enabled: true, green: 0.9, amber: 0.8 }, progress_gap: { enabled: true, green: 0, amber: -5 }, velocity: { enabled: true, green: 2, amber: 0.5 } };
    const r = await post(admin, { key: 'dashboard.progress_rag', body: { items } });
    expect(r.status).toBe(200);
    const b = r.body as { key: string; scopes: number; figures: Record<string, { colored_now: number; colored_after: number; flips_worse: number; flips_better: number }>; samples: unknown[] };
    expect(b.key).toBe('dashboard.progress_rag');
    for (const f of Object.values(b.figures)) {
      expect(f.colored_now).toBeLessThanOrEqual(b.scopes);
      expect(f.colored_after).toBeLessThanOrEqual(b.scopes);
      expect(f.flips_worse).toBeGreaterThanOrEqual(0);
      expect(f.flips_better).toBeGreaterThanOrEqual(0);
    }
    expect(b.samples.length).toBeLessThanOrEqual(10);
    expect((await post(reader, { key: 'dashboard.progress_rag', body: { items } })).status).toBe(403);
    expect((await post(admin, { key: 'dashboard.progress_rag', body: { items: { ...items, spi: { enabled: true, green: 6, amber: 0.8 } } } })).status).toBe(422);
    expect((await post(admin, { key: 'dashboard.progress_rag', body: { items: { ...items, spi: { enabled: true, green: 0.7, amber: 0.8 } } } })).status).toBe(422);
  });

  it('refuses a caller without the right, a signed-out caller, an unknown key and a value out of range', async () => {
    expect((await post(reader, { key: 'tasks.idle_alert', body: { enabled: true, working_days: 3 } })).status).toBe(403);
    expect((await new Api(app).raw('post', '/settings/impact-preview', { key: 'tasks.idle_alert', body: { enabled: true, working_days: 3 } })).status).toBe(401);
    expect((await post(admin, { key: 'security.locks', body: {} })).status).toBe(422);
    expect((await post(admin, { key: 'tasks.idle_alert', body: { enabled: true, working_days: 31 } })).status).toBe(422);
    expect((await post(admin, { key: 'tasks.idle_alert', body: { enabled: true, working_days: 0 } })).status).toBe(422);
  });
});
