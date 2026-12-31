import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EVENT_REGISTRY, RECORD_EVENTS, canonicalEvent, isKnownEventPair,
} from '../src/jobs/event-coverage-registry';

describe('LINK-09 event registry', () => {
  it('aliases resolve to the emitted names', () => {
    expect(canonicalEvent('register', 'register.created')).toBe('created');
    expect(canonicalEvent('register', 'register.updated')).toBe('updated');
    expect(canonicalEvent('register', 'returned')).toBe('rejected');
    expect(canonicalEvent('register', 'no_such_event')).toBeNull();
  });

  it('every offered pair has AR/EN labels and subject fields; missing sources are in', () => {
    for (const e of EVENT_REGISTRY) {
      expect(e.label_en.length).toBeGreaterThan(0);
      expect(e.label_ar.length).toBeGreaterThan(0);
      expect(e.subject_fields.length).toBeGreaterThan(0);
    }
    const sources = new Set(EVENT_REGISTRY.map((e) => e.source));
    for (const s of ['methodology', 'governance', 'scheduler', 'qr_labels', 'what_if', 'link_trigger', 'link_rules']) {
      expect(sources.has(s)).toBe(true);
    }
    expect(isKnownEventPair('scheduler', 'loop_failed')).toBe(true);
    expect(RECORD_EVENTS).toContain('field_changed');
    expect(RECORD_EVENTS).toContain('rejected');
  });

  it('migration+mirror identical; discovery, unknown log, field_changed per field', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612312403_link09_event_registry/migration.sql'), 'utf8');
    expect(readFileSync(join(root, 'db/sql/202612312403_link09_event_registry.sql'), 'utf8')).toBe(mig);
    expect(mig).toContain('automation_event_registry');
    expect(mig).toContain('automation_event_registry_refresh');
    expect(mig).toContain('automation_event_unknown_log');
    expect(mig).toContain("'field_changed'");
    expect(mig).toContain('jsonb_object_keys');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
  });

  it('save refuses unknown pairs; selects are dependent; scheduler emits with job context', () => {
    const root = join(__dirname, '..', '..', '..');
    const svc = readFileSync(join(root, 'apps/api/src/jobs/automation-flows.service.ts'), 'utf8');
    expect(svc).toContain('validateTriggerEvent');
    expect(svc).toContain('is not in the event registry');
    expect(svc).toContain('engine_events');
    const page = readFileSync(join(root, 'apps/web/src/pages/settings/AutomationFlows.tsx'), 'utf8');
    expect(page).toContain('catalogue.engine_events.filter');
    const jobs = readFileSync(join(root, 'apps/api/src/jobs/jobs.service.ts'), 'utf8');
    expect(jobs).toContain("jobContext('scheduler_loop_failed')");
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('LINK-09 execution proof as sham_app', () => {
  it('event registry refresh/json execute as sham_app admin; anon refused; direct empty', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const refreshed = await asApp(async () => (await execDb.query(
        `SELECT public.automation_event_registry_refresh() AS j`)).rows[0].j);
      expect(refreshed).toBeTruthy();
      const registry = await asApp(async () => (await execDb.query(
        `SELECT public.automation_event_registry_json() AS j`)).rows[0].j);
      expect(Array.isArray(registry.items)).toBe(true);
      expect(registry.items.length).toBeGreaterThan(0);
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.automation_event_registry`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.automation_event_registry_json()`), /permission denied|privilege/i);
      await expectRefused(() => execDb.query(
        `SELECT public.automation_event_registry_refresh()`), /permission denied|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
