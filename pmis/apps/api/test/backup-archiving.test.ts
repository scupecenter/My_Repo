import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARCHIVE_DEFAULTS, ARCHIVE_DOMAINS, archiveDue, type ArchiveRuntimePolicy } from '../src/settings/backup-activation.service';

/**
 * Archiving/retention (12430): unified policies on the Backup screen. Static checks over the
 * migration, service, controller, screen and contract; the doors themselves run in the database
 * suites. Defaults are disabled, a legal hold stops every run, and the audit domain never deletes.
 */
const root = join(__dirname, '..', '..', '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const sql = read('db/sql/12430_archive_retention.sql');
const mirror = read('apps/api/prisma/migrations/12430_archive_retention/migration.sql');
const svc = read('apps/api/src/settings/backup-activation.service.ts');
const ctl = read('apps/api/src/settings/backup-settings.controller.ts');
const screen = read('apps/web/src/pages/settings/BackupSettings.tsx');
const contract = read('contracts/openapi.yaml');
const scheduledSql = read('db/sql/12433_archive_scheduled_run.sql');
const scheduledMirror = read('apps/api/prisma/migrations/12433_archive_scheduled_run/migration.sql');
const reservations = read('docs/reference/migration-reservations.md');

describe('archiving and retention policies (12430)', () => {
  it('defaults are disabled with the retention floors the door enforces', () => {
    expect(ARCHIVE_DOMAINS).toEqual(['notifications', 'mail', 'audit']);
    expect(ARCHIVE_DEFAULTS).toEqual({
      notifications: { retention_days: 365, floor_days: 30 },
      mail: { retention_days: 90, floor_days: 7 },
      audit: { retention_days: 365, floor_days: 365 },
    });
    expect(sql).toContain("('notifications', 365), ('mail', 90), ('audit', 365)");
    expect(sql).toContain('enabled boolean NOT NULL DEFAULT false');
  });

  it('the migration mirror is byte-identical and the doors are guarded and audited', () => {
    expect(mirror).toBe(sql);
    for (const door of ['admin_archive_policies', 'admin_save_archive_policy', 'admin_reset_archive_policy',
      'admin_archive_dry_run', 'admin_archive_run']) {
      expect(sql).toContain(door);
    }
    expect(sql).toContain("calc_require_admin('admin.settings', true)");
    expect(sql).toContain('calc_require_reason');
    expect(sql).toContain('precondition_failed');
    expect(sql).toContain("'archive_policy_save'");
    expect(sql).toContain("'archive_policy_reset'");
    expect(sql).toContain("'archive_policy_run'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });

  it('a legal hold and a disabled policy refuse the run; the dry run changes nothing', () => {
    expect(sql).toContain('cur.legal_hold');
    expect(sql).toContain("log_legal_hold_active('audit_log')");
    expect(sql).toContain("'legal_hold'");
    expect(sql).toContain('NOT cur.enabled');
    expect(sql).toContain('archive_due_count');
    expect(sql).toContain("'dry_run', true");
  });

  it('archive-before-delete, terminal rows only, and the audit domain never deletes', () => {
    expect(sql).toContain('archive_before_delete');
    expect(sql).toContain('read_at IS NOT NULL');
    expect(sql).toContain("status IN ('sent', 'dead', 'logged', 'suppressed')");
    expect(sql).toContain("set_config('pmis.log_purge', 'mail_outbox', true)");
    expect(sql).toContain('INSERT INTO public.audit_log_archive');
    expect(sql).not.toContain('DELETE FROM public.audit_log');
    expect(sql).toContain('LIMIT 5000');
    // Mail bodies (secret links) never enter the archive payload.
    expect(sql).toContain("to_jsonb(m) - 'body_text'");
  });

  it('the routes, screen and contract carry the five archiving operations', () => {
    for (const route of ['@Get("archiving")', '@Put("archiving/:domain")', '@Post("archiving/:domain/test")',
      '@Post("archiving/:domain/run")', '@Post("archiving/:domain/reset")']) {
      expect(ctl).toContain(route);
    }
    expect(svc).toContain("requireAdmin('admin.settings', 'edit')");
    expect(screen).toContain('backup-archiving');
    expect(screen).toContain('arc_test');
    for (const op of ['getArchivePolicies', 'setArchivePolicy', 'testArchivePolicy', 'runArchivePolicy', 'resetArchivePolicy']) {
      expect(contract).toContain(`operationId: ${op}`);
    }
  });

  it('the scheduled outlet (12433) shares the manual core inside the existing tick, with no parallel engine', () => {
    expect(scheduledMirror).toBe(scheduledSql);
    expect(scheduledSql).toContain('schedule_enabled boolean NOT NULL DEFAULT false');
    expect(scheduledSql).toContain('schedule_hour integer NOT NULL DEFAULT 3');
    // One core for both entry gates; the manual door keeps admin + reason, the
    // scheduled outlet checks the admin-configured schedule instead.
    expect(scheduledSql).toContain('archive_run_core');
    expect(scheduledSql).toContain("archive_run_core(p_domain, p_reason, 'manual')");
    expect(scheduledSql).toContain("archive_run_core(p_domain, 'scheduled archiving', 'scheduled')");
    expect(scheduledSql).toContain('system_archive_run');
    expect(scheduledSql).toContain('system_archive_policies');
    expect(scheduledSql).toContain('NOT cur.schedule_enabled');
    // The same floors, legal hold, batches and archive-only audit domain as 12430.
    expect(scheduledSql).toContain("log_legal_hold_active('audit_log')");
    expect(scheduledSql).toContain('LIMIT 5000');
    expect(scheduledSql).toContain("to_jsonb(m) - 'body_text'");
    expect(scheduledSql).not.toContain('DELETE FROM public.audit_log');
    // A scheduled failure is recorded, never raised into the tick.
    expect(scheduledSql).toContain('EXCEPTION WHEN OTHERS');
    expect(scheduledSql).toContain("'ok', false");
    // The core is definer-only; the outlet is application-role only, never PUBLIC.
    expect(scheduledSql).toContain('REVOKE ALL ON FUNCTION %s FROM PUBLIC');
    expect(svc).toContain('tickArchiving');
    expect(svc).toContain('system_archive_run');
    expect(svc).toContain('schedule_enabled');
    expect(screen).toContain('arc_schedule');
    expect(contract).toContain('version: 0.15.12433');
    expect(contract).toContain('schedule_enabled');
    expect(contract).toContain('schedule_hour');
  });

  it('migration reservations carry 12322, 12422, 12430 and 12433 exactly once', () => {
    for (const row of ['| 12322 | storage_s3_settings |', '| 12422 | backup_activation |',
      '| 12430 | archive_retention |', '| 12433 | archive_scheduled_run |']) {
      expect(reservations.split(row).length - 1).toBe(1);
    }
  });

  it('archiveDue: enabled and scheduled, at or after the hour, once a day, legal hold stops it', () => {
    const base: ArchiveRuntimePolicy = {
      domain: 'notifications', enabled: true, legal_hold: false,
      schedule_enabled: true, schedule_hour: 3, last_run: null,
    };
    const at = (h: number) => new Date(2026, 11, 19, h, 15);
    expect(archiveDue(base, at(2))).toBe(false);
    expect(archiveDue(base, at(3))).toBe(true);
    expect(archiveDue(base, at(23))).toBe(true);
    expect(archiveDue({ ...base, enabled: false }, at(9))).toBe(false);
    expect(archiveDue({ ...base, schedule_enabled: false }, at(9))).toBe(false);
    expect(archiveDue({ ...base, legal_hold: true }, at(9))).toBe(false);
    const ranToday = { ...base, last_run: { at: new Date(2026, 11, 19, 3, 5).toISOString(), ok: true } };
    expect(archiveDue(ranToday, at(9))).toBe(false);
    const failedToday = { ...base, last_run: { at: new Date(2026, 11, 19, 3, 5).toISOString(), ok: false } };
    expect(archiveDue(failedToday, at(9))).toBe(false);
    const ranYesterday = { ...base, last_run: { at: new Date(2026, 11, 18, 3, 5).toISOString(), ok: true } };
    expect(archiveDue(ranYesterday, at(9))).toBe(true);
  });
});
