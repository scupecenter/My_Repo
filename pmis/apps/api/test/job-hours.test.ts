import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyJobHours, JOB_HOUR_DEFAULTS, jobHour, onJobHoursChange, resetJobHours, RUN_NOW_CODES } from '../src/schedules/job-hours';
import { jobHoursPutSchema, runNowSchema } from '../src/schedules/schedules.schema';

/** Settings review item 3 (migration 2772): the job hours and run-now. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021621_job_hours', 'migration.sql'), 'utf8');

describe('job hours', () => {
  afterEach(() => resetJobHours());

  it('defaults are the former code hours and the SQL defaults match the code', () => {
    expect(JOB_HOUR_DEFAULTS).toEqual({ daily: 2, storage_purge: 3, malware_rescan: 4, integrity: 3 });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(JOB_HOUR_DEFAULTS);
  });

  it('the SQL run-now list matches the code list', () => {
    const list = /p_code NOT IN \(([^)]+)\)/.exec(sql)![1]!.split(',').map((x) => x.trim().replace(/'/g, ''));
    expect(list).toEqual([...RUN_NOW_CODES]);
  });

  it('reads the default until a value is applied, ignores a value out of range, and resets', () => {
    expect(jobHour('daily')).toBe(2);
    applyJobHours({ daily: 5, storage_purge: 24, malware_rescan: 'x', integrity: 0 });
    expect(jobHour('daily')).toBe(5);
    expect(jobHour('storage_purge')).toBe(3);
    expect(jobHour('malware_rescan')).toBe(4);
    expect(jobHour('integrity')).toBe(0);
    resetJobHours();
    expect(jobHour('daily')).toBe(2);
  });

  it('tells the listeners only when an hour changed', () => {
    let n = 0;
    const off = onJobHoursChange(() => { n += 1; });
    applyJobHours({ daily: 2 });
    expect(n).toBe(0);
    applyJobHours({ daily: 6 });
    expect(n).toBe(1);
    off();
    applyJobHours({ daily: 7 });
    expect(n).toBe(1);
  });

  it('the bodies are strict', () => {
    const ok = { reason: 'Because', daily: 2, storage_purge: 3, malware_rescan: 4, integrity: 3 };
    expect(jobHoursPutSchema.safeParse(ok).success).toBe(true);
    expect(jobHoursPutSchema.safeParse({ ...ok, daily: 24 }).success).toBe(false);
    expect(jobHoursPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(runNowSchema.safeParse({ code: 'daily', reason: 'Because' }).success).toBe(true);
    expect(runNowSchema.safeParse({ code: 'anything', reason: 'Because' }).success).toBe(false);
  });
});
