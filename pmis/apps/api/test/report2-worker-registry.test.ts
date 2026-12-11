import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';
import type { DbService } from '../src/db/db.service';
import { gated, JOB_REGISTRY_CODES, jobEnabled } from '../src/jobs/job-gate';

/** Report2 A1/A2 (migration 8040): process role defaults, the complete registry list and the shared gate. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8040_worker_registry_complete', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '8040_worker_registry_complete.sql'), 'utf8');
const seed1097 = readFileSync(join(root, 'db', 'sql', '1097_notify_pipeline.sql'), 'utf8');
const migration9625 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9625_external_integrations_jira_sync', 'migration.sql'), 'utf8');
const mirror9625 = readFileSync(join(root, 'db', 'sql', '9625_external_integrations_jira_sync.sql'), 'utf8');

const seeded = (sql: string): string[] => {
  const block = /INSERT INTO job_registry \(code, label_en, label_ar, cadence\) VALUES([\s\S]*?)ON CONFLICT/.exec(sql)?.[1] ?? '';
  return [...block.matchAll(/\('([a-z][a-z0-9_]*)', '/g)].map((m) => m[1] as string);
};

const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://pmis_app@127.0.0.1:5432/pmis',
  LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef',
  TOTP_ENC_KEY: 'aa'.repeat(32),
  SHAM_CONTEXT_KEY: 'bb'.repeat(32),
  FILE_ENC_KEY: 'cc'.repeat(32),
  ...over,
});

describe('PROCESS_ROLE (Report2 A1)', () => {
  it('defaults to all (HTTP + loops), so an existing deployment is unchanged', () => {
    const c = loadConfig(env());
    expect(c.processRole).toBe('all');
    expect(c.jobsEnabled).toBe(true);
  });
  it('api serves HTTP only: no loop timers even with JOBS_ENABLED=true', () => {
    const c = loadConfig(env({ PROCESS_ROLE: 'api', JOBS_ENABLED: 'true' }));
    expect(c.processRole).toBe('api');
    expect(c.jobsEnabled).toBe(false);
  });
  it('worker runs the loops, still honouring JOBS_ENABLED=false and the test default', () => {
    expect(loadConfig(env({ PROCESS_ROLE: 'worker' })).jobsEnabled).toBe(true);
    expect(loadConfig(env({ PROCESS_ROLE: 'worker', JOBS_ENABLED: 'false' })).jobsEnabled).toBe(false);
    expect(loadConfig(env({ PROCESS_ROLE: 'worker', NODE_ENV: 'test' })).jobsEnabled).toBe(false);
  });
  it('an unknown role refuses to start', () => {
    expect(() => loadConfig(env({ PROCESS_ROLE: 'both' }))).toThrow(/PROCESS_ROLE/);
  });
  it('external channels stay off by default in every role', () => {
    for (const role of ['api', 'worker', 'all']) {
      const c = loadConfig(env({ PROCESS_ROLE: role }));
      expect(c.mail?.enabled).toBe(false);
      expect(c.webPush.enabled).toBe(false);
      expect(c.scan.mode).toBe('off');
    }
  });
});

describe('job registry completeness (Report2 A2, 8040)', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
  });
  it('the 9625 migration and its db/sql mirror are byte-identical', () => {
    expect(mirror9625).toBe(migration9625);
  });
  it('1097 seeds plus 8040 seeds plus 9625 seeds are exactly the canonical code list, default ON', () => {
    const all = [...seeded(seed1097), ...seeded(migration), ...seeded(migration9625)];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...JOB_REGISTRY_CODES].sort());
    expect(migration).toContain("'minutes'");
    expect(migration).not.toMatch(/is_active[^)]*false/);
    expect(migration9625).toContain("('jira_sync', 'Jira sync tick', 'مزامنة Jira', 'minutes')");
    expect(migration9625).not.toMatch(/is_active[^)]*false/);
  });
  it('the five passes that had no run row are registered', () => {
    for (const code of ['dashboard_snapshot', 'contractor_alerts', 'sla_escalation', 'export_schedules', 'data_reset_cooloff']) {
      expect(JOB_REGISTRY_CODES).toContain(code);
    }
  });
  it('the Jira sync tick (9625) is registered, minutes cadence, default ON', () => {
    expect(JOB_REGISTRY_CODES).toContain('jira_sync');
    expect(seeded(migration9625)).toEqual(['jira_sync']);
  });
});

describe('job gate', () => {
  const dbWith = (on: boolean | Error): DbService => ({
    client: {
      $queryRaw: async () => {
        if (on instanceof Error) throw on;
        return [{ on }];
      },
    },
  }) as unknown as DbService;

  it('asks job_enabled and honours an admin switch-off', async () => {
    expect(await jobEnabled(dbWith(true), 'mail_send')).toBe(true);
    expect(await jobEnabled(dbWith(false), 'mail_send')).toBe(false);
    let ran = 0;
    await gated(dbWith(false), 'mail_send', async () => { ran += 1; });
    await gated(dbWith(true), 'mail_send', async () => { ran += 1; });
    expect(ran).toBe(1);
  });
  it('fails open: a registry read error never stops a loop', async () => {
    expect(await jobEnabled(dbWith(new Error('db down')), 'security_alerts')).toBe(true);
  });
});
