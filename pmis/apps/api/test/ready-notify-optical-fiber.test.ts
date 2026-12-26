import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 0.15.9898 (migration 9777): the ready-notice message key joins the generic names, deprecated alias kept. */
const sql = readFileSync(join(__dirname, '../../../db/sql/9777_optical_fiber_ready_notice.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/9777_optical_fiber_ready_notice/migration.sql'), 'utf8');

describe('9777 optical fiber ready notice', () => {
  it('is mirrored and adds no table, trigger, grant or permission', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+TRIGGER|INSERT\s+INTO\s+(permissions|roles)/i);
  });
  it('normalizes the seeded rule, renames the enum and keeps the alias', () => {
    expect(sql).toContain("'procurement_optical_fiber_ready'");
    expect(sql).toContain("'message_key', 'generic'");
    expect(sql).toContain("'hlc_ready'"); // deprecated alias stays accepted
    expect(sql).toContain('Procurement approved: Optical fiber execution data can be entered');
  });
  it('never edits 4216', () => {
    const old = readFileSync(join(__dirname, '../../../db/sql/4216_ready_notify_generic.sql'), 'utf8');
    expect(old).toContain("'procurement_hlc_ready', 'enabled', true");
    expect(old).toContain("title := 'Procurement approved: HLC execution data can be entered'");
  });
});
