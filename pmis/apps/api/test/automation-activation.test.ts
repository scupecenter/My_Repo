import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** AUTO-18 (9999996): one activation action, prerequisites, reversible off. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9999996_automation_activation', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9999996_automation_activation.sql'), 'utf8');
const jobsService = readFileSync(join(__dirname, '..', 'src', 'jobs', 'jobs.service.ts'), 'utf8');
const flowsService = readFileSync(join(__dirname, '..', 'src', 'jobs', 'automation-flows.service.ts'), 'utf8');

describe('automation activation (AUTO-18, 9999996)', () => {
  it('migration and db/sql mirror are byte-identical and SQL is clean', () => {
    expect(mirror).toBe(migration);
    expect(migration).not.toContain('pg_get_functiondef');
    expect(migration).not.toContain('pmis_definer');
  });
  it('status lists prerequisites with page+fix and queue age/alert', () => {
    expect(migration).toContain('automation_activation_status');
    for (const k of ['orchestration_enabled', 'event_intake', 'outbox', 'event_bus_job', 'action_types']) {
      expect(migration).toContain(k);
    }
    expect(migration).toContain('oldest_pending_seconds');
    expect(migration).toContain('alert_oldest_over_15m');
    expect(migration).toContain('last_processed_at');
  });
  it('levels set switches + minute bus job; off restores prior values', () => {
    expect(migration).toContain('admin_automation_activate');
    for (const level of ['notify_only', 'assist', 'full', 'off']) expect(migration).toContain(level);
    expect(migration).toContain("cadence = 'every_minute'");
    expect(migration).toContain('automation.activation_prior');
    expect(migration).toContain('log_audit_write');
  });
  it('bus drains every minute and activation rides the existing door', () => {
    expect(jobsService).toContain('EVENT_BUS_TICK_MS = 60_000');
    expect(flowsService).toContain('admin_automation_activate');
    expect(flowsService).toContain('automation_activation_status()');
  });
});
