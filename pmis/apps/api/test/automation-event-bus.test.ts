import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DbService } from '../src/db/db.service';
import { gated, JOB_REGISTRY_CODES, jobEnabled } from '../src/jobs/job-gate';

/**
 * Architecture item 17 (migration 4298): the one automation event bus over
 * the 4297 outbox — defined seq order per subject, canonical dedupe,
 * retry/dead-letter, visible failure, audited replay, effective disable.
 * Pure checks, no database: the SQL contract is read as text and the
 * runtime gate is exercised with a mock client.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4298_automation_event_bus_order', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '4298_automation_event_bus_order.sql'), 'utf8');
const jobsService = readFileSync(join(__dirname, '..', 'src', 'jobs', 'jobs.service.ts'), 'utf8');

const dbWith = (on: boolean | Error, lockOk = true): DbService => ({
  client: {
    $queryRaw: async () => {
      if (on instanceof Error) throw on;
      return [{ on }];
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $queryRaw: async () => [{ ok: lockOk }] }),
  },
}) as unknown as DbService;

describe('automation event bus (item 17, 4298)', () => {
  it('migration and db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
  });

  it('defined order: monotonic seq, canonical subject, head-of-line drain', () => {
    expect(migration).toContain('seq bigint GENERATED ALWAYS AS IDENTITY');
    expect(migration).toContain('automation_event_subject_key');
    expect(migration).toContain('e.seq < x.seq');
    expect(migration).toContain('ORDER BY x.seq');
    expect(migration).toContain("'blocked'");
  });

  it('dedupe stays canonical: one row per occurrence, duplicate returns its seq', () => {
    expect(migration).toContain('ON CONFLICT (dedupe_key) DO NOTHING');
    expect(migration).toContain("'duplicate'");
    expect(migration).toContain('occurrence_key');
  });

  it('visible failure and audited, idempotent replay; disable is effective', () => {
    expect(migration).toContain('automation_event_bus_json');
    expect(migration).toContain('dead_letters');
    expect(migration).toContain('admin_automation_event_replay');
    expect(migration).toContain('automation_event_replay');
    expect(migration).toContain("'not_dead'");
    expect(migration).toContain("'off'");
    // No subject payload in the health door: ids and errors only.
    expect(migration).not.toContain('jsonb_agg(subject');
  });

  it('the hourly drain tick is registered and seeded OFF (activation lock)', () => {
    expect(JOB_REGISTRY_CODES).toContain('automation_event_bus');
    expect(migration).toMatch(/\('automation_event_bus',[\s\S]*?'hourly', false\)/);
    expect(jobsService).toContain('automationEventBusTick');
    expect(jobsService).toContain("gated(this.db, 'automation_event_bus'");
  });

  it('seeded OFF fails closed; a safety loop still fails open', async () => {
    expect(await jobEnabled(dbWith(new Error('db down')), 'automation_event_bus')).toBe(false);
    expect(await jobEnabled(dbWith(new Error('db down')), 'security_alerts')).toBe(true);
    expect(await jobEnabled(dbWith(false), 'automation_event_bus')).toBe(false);
    expect(await jobEnabled(dbWith(true), 'automation_event_bus')).toBe(true);
  });

  it('gated honours the signed-context check and the single-operation lock', async () => {
    let ran = 0;
    expect(await gated(dbWith(true), 'automation_event_bus', async () => { ran += 1; }, async () => false)).toBe(false);
    expect(ran).toBe(0);
    expect(await gated(dbWith(true, false), 'automation_event_bus', async () => { ran += 1; }, async () => true)).toBe(false);
    expect(ran).toBe(0);
    expect(await gated(dbWith(true, true), 'automation_event_bus', async () => { ran += 1; }, async () => true)).toBe(true);
    expect(ran).toBe(1);
  });
});
