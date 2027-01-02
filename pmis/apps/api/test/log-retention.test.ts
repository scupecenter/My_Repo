import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Settings deep review item 27 (migration 3272, contract 0.15.3272): the retention overview and the mail outbox editor. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021321_log_retention_overview', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '202701021321_log_retention_overview.sql'), 'utf8');

describe('log retention overview (3272)', () => {
  it('the prisma mirror is byte-identical to db/sql', () => {
    expect(sql).toBe(mirror);
  });

  it('adds exactly the two doors and guards the existing mail key; no table and no new key', () => {
    for (const f of ['log_retention_overview()', 'admin_set_mail_retention(p_days integer, p_reason text, p_version integer DEFAULT NULL)']) expect(sql).toContain(`CREATE OR REPLACE FUNCTION ${f}`);
    for (const trg of ['b_settings_mail_retention', 'b_settings_mail_retention_update', 'b_settings_mail_retention_delete']) expect(sql).toContain(`CREATE TRIGGER ${trg}`);
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toMatch(/INSERT INTO settings/i);
    expect(sql).toContain("key = 'mail.retention_days'");
    expect(sql).not.toContain('logs.retention\', jsonb'); // Security > Retention is read, never written
  });

  it('reads only the existing keys and keeps the fixed rows', () => {
    for (const k of ['recycle_bin.settings', 'mail.retention_days', 'notifications.policy', 'logs.retention']) expect(sql).toContain(k);
    expect(sql).toContain("'view_log_years', 10");
    expect(sql).toContain("'push_logged', false");
  });

  it('the mail editor is System Admin only, ranged 7 to 365, audited and version-checked', () => {
    expect(sql).toContain("calc_require_admin('settings', true)");
    expect(sql).toContain('p_days < 7 OR p_days > 365');
    expect(sql).toContain("'mail_retention_update'");
    expect(sql).toContain('precondition_failed');
  });
});
