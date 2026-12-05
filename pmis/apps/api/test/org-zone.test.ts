import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyOrgZone, isKnownZone, ORG_ZONE_DEFAULT, orgZone, resetOrgZone } from '../src/org-zone/org-zone';
import { orgZonePutSchema } from '../src/org-zone/org-zone.schema';
import { exifWallToInstant } from '../src/documents/exif';

/** Settings review item 1 (migration 2773): the organisation time zone. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2773_org_timezone', 'migration.sql'), 'utf8');

describe('organisation time zone', () => {
  afterEach(() => resetOrgZone());

  it('the default is the former hard-coded zone and the SQL default matches', () => {
    expect(ORG_ZONE_DEFAULT).toBe('Africa/Tripoli');
    expect(orgZone()).toBe('Africa/Tripoli');
    expect(sql).toContain("'default', 'Africa/Tripoli'");
    expect(sql).toContain("coalesce(s.value #>> '{}', 'Africa/Tripoli')");
  });

  it('takes a known zone, ignores an unknown one, and resets', () => {
    applyOrgZone('Europe/London');
    expect(orgZone()).toBe('Europe/London');
    applyOrgZone('Mars/Base');
    expect(orgZone()).toBe('Africa/Tripoli');
    applyOrgZone(42);
    expect(isKnownZone('')).toBe(false);
    expect(orgZone()).toBe('Africa/Tripoli');
  });

  it('the EXIF wall clock follows the zone by default', () => {
    const wall = new Date('2026-06-01T12:00:00Z');
    const tripoli = exifWallToInstant(wall).getTime();
    applyOrgZone('America/New_York');
    expect(exifWallToInstant(wall).getTime()).toBeGreaterThan(tripoli);
  });

  it('the PUT body is strict', () => {
    expect(orgZonePutSchema.safeParse({ reason: 'Because', timezone: 'Europe/London' }).success).toBe(true);
    expect(orgZonePutSchema.safeParse({ reason: 'Because' }).success).toBe(false);
    expect(orgZonePutSchema.safeParse({ reason: 'Because', timezone: 'Europe/London', extra: 1 }).success).toBe(false);
  });
});
