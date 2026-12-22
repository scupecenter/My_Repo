import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { retentionAction, DEFAULT_RETENTION } from '../src/notifications/notification-retention';

const read = (rel: string): string => readFileSync(join(__dirname, rel), 'utf8');
describe('ARCH46-44 unified retention policy', () => {
  it('archives old read, keeps unread forever by default', () => {
    expect(retentionAction({ kind: 'x', read: true, ageDays: 91, archivedDays: null })).toBe('archive');
    expect(retentionAction({ kind: 'x', read: false, ageDays: 9999, archivedDays: null })).toBe('keep');
  });
  it('purges only long-archived, legal hold exempt, disabled keeps all', () => {
    expect(retentionAction({ kind: 'x', read: true, ageDays: 999, archivedDays: 366 })).toBe('purge');
    expect(retentionAction({ kind: 'legal', read: true, ageDays: 999, archivedDays: 999 },
      { ...DEFAULT_RETENTION, legalHoldKinds: ['legal'] })).toBe('keep');
    expect(retentionAction({ kind: 'x', read: true, ageDays: 999, archivedDays: 999 },
      { ...DEFAULT_RETENTION, enabled: false })).toBe('keep');
  });
});

describe('ARCH46-44 retention tick wiring', () => {
  it('is scheduled by the one daily job behind its own registry switch', () => {
    const jobs = read('../src/jobs/jobs.service.ts');
    expect(jobs).toContain('notifications_retention_tick()');
    expect(jobs).toContain("this.runs.run('notifications_retention'");
    expect(jobs).toContain("this.jobEnabled('notifications_retention')");
    expect(read('../src/jobs/job-gate.ts')).toContain("'notifications_retention'");
  });
  it('seeds the registry row and grants the door definer-owned, never PUBLIC', () => {
    const sql = read('../prisma/migrations/12644_notifications_mobile_retention/migration.sql');
    expect(sql).toContain("INSERT INTO job_registry");
    expect(sql).toContain("'notifications_retention'");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.notifications_retention_tick() FROM PUBLIC');
    expect(sql).toContain('OWNER TO pmis_definer');
  });
});
