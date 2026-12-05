import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyOrgTimeZone, isTimeZone, onJobHoursChange, orgTimeZone, ORG_TIME_ZONE_DEFAULT, resetJobHours } from '../src/schedules/job-hours';
import { orgTimeZonePutSchema } from '../src/org-time-zone/org-time-zone.schema';
import { exifWallToInstant } from '../src/documents/exif';

/** SET-PROP-1 (migration 4873): the organisation time zone. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4873_org_time_zone', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4873_org_time_zone.sql'), 'utf8');

describe('organisation time zone', () => {
  afterEach(() => resetJobHours());

  it('the default is the zone used before, in the code and in the SQL, and the mirror is identical', () => {
    expect(ORG_TIME_ZONE_DEFAULT).toBe('Africa/Tripoli');
    expect(sql).toContain("RETURN 'Africa/Tripoli';");
    expect(sql).toContain("'default', 'Africa/Tripoli'");
    expect(mirror).toBe(sql);
  });

  it('reads the default until a zone is applied, ignores an unknown name, and resets', () => {
    expect(orgTimeZone()).toBe('Africa/Tripoli');
    applyOrgTimeZone('Europe/Paris');
    expect(orgTimeZone()).toBe('Europe/Paris');
    applyOrgTimeZone('Mars/Base');
    expect(orgTimeZone()).toBe('Africa/Tripoli');
    applyOrgTimeZone('Asia/Dubai');
    resetJobHours();
    expect(orgTimeZone()).toBe('Africa/Tripoli');
    expect(isTimeZone('Asia/Dubai')).toBe(true);
    expect(isTimeZone('')).toBe(false);
    expect(isTimeZone(5)).toBe(false);
  });

  it('tells the timers only when the zone changed', () => {
    let n = 0;
    const off = onJobHoursChange(() => { n += 1; });
    applyOrgTimeZone('Africa/Tripoli');
    expect(n).toBe(0);
    applyOrgTimeZone('Asia/Dubai');
    expect(n).toBe(1);
    off();
  });

  it('the photo clock follows the zone and keeps the old result by default', () => {
    const wall = new Date(Date.UTC(2026, 0, 10, 12, 0, 0));
    expect(exifWallToInstant(wall).toISOString()).toBe('2026-01-10T10:00:00.000Z');   // Tripoli is UTC+2 all year
    applyOrgTimeZone('Asia/Dubai');
    expect(exifWallToInstant(wall).toISOString()).toBe('2026-01-10T08:00:00.000Z');
  });

  it('the body is strict', () => {
    expect(orgTimeZonePutSchema.safeParse({ reason: 'Because', time_zone: 'Africa/Tripoli' }).success).toBe(true);
    expect(orgTimeZonePutSchema.safeParse({ reason: 'Because', time_zone: '' }).success).toBe(false);
    expect(orgTimeZonePutSchema.safeParse({ reason: 'Because', time_zone: 'Africa/Tripoli', extra: 1 }).success).toBe(false);
  });

  it('no place in the API source still has the zone written in a query', () => {
    const out = execSync(`grep -rn "AT TIME ZONE 'Africa/Tripoli'" ${join(__dirname, '..', 'src')} || true`, { encoding: 'utf8' });
    expect(out).toBe('');
  });
});
