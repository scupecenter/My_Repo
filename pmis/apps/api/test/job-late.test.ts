import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JOB_LATE_DEFAULTS, JOB_LATE_KEYS, JOB_LATE_MAX, JOB_LATE_MIN } from '../src/schedules/job-late';
import { jobLatePutSchema } from '../src/schedules/schedules.schema';

/** Settings review item 26 (migration 2777): the job lateness limits. Pure checks, no database. */
const dir = join(__dirname, '..', 'prisma', 'migrations', '2777_job_late_after');
const sql = readFileSync(join(dir, 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '2777_job_late_after.sql'), 'utf8');

describe('job lateness limits', () => {
  it('the SQL mirror is identical and the SQL defaults match the code', () => {
    expect(sql).toBe(mirror);
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(JOB_LATE_DEFAULTS);
  });

  it('the SQL key list and range match the code', () => {
    const list = /k NOT IN \(([^)]+)\)/.exec(sql)![1]!.split(',').map((x) => x.trim().replace(/'/g, ''));
    expect(list).toEqual(JOB_LATE_KEYS);
    expect(sql).toContain(`NOT BETWEEN ${JOB_LATE_MIN} AND ${JOB_LATE_MAX}`);
  });

  it('adds no table, role or permission key', () => {
    expect(sql).not.toMatch(/CREATE TABLE|CREATE ROLE|permission_key/i);
  });

  it('the body is strict and bounded', () => {
    const ok = { reason: 'Because', daily: 26, notification_policy: 3, storage_purge: 26, malware_rescan: 26, integrity: 26 };
    expect(jobLatePutSchema.safeParse(ok).success).toBe(true);
    expect(jobLatePutSchema.safeParse({ ...ok, daily: 0 }).success).toBe(false);
    expect(jobLatePutSchema.safeParse({ ...ok, daily: 169 }).success).toBe(false);
    expect(jobLatePutSchema.safeParse({ ...ok, integrity: 1.5 }).success).toBe(false);
    expect(jobLatePutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(jobLatePutSchema.safeParse({ ...ok, reason: '' }).success).toBe(false);
  });
});
