import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupSettingsResponseSchema } from '../src/settings/backup-settings.schema';

/**
 * Settings > Data > Backup (audit P14, gap 12): GET /settings/backup is a read-only status door over what already
 * exists. Pure checks, no database. No migration: the endpoint reads system_values_json('backup') (8860), the
 * System Log and log_job_runs_read, and adds no table, function, role or grant.
 */
const root = join(__dirname, '..', '..', '..');
const src = (f: string) => readFileSync(join(root, 'apps', 'api', 'src', 'settings', f), 'utf8');
const svc = src('backup-settings.service.ts');
const ctl = src('backup-settings.controller.ts');
const schema = src('backup-settings.schema.ts');
const installer = readFileSync(join(root, 'tools', 'install', 'install-db-backup.sh'), 'utf8');
const backupSh = readFileSync(join(root, 'infra', 'backup', 'db-backup.sh'), 'utf8');
const checkSh = readFileSync(join(root, 'infra', 'backup', 'db-backup-check.sh'), 'utf8');
const missing = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '0240_backup_missing_alert', 'migration.sql'), 'utf8');
const jobs = readFileSync(join(root, 'apps', 'api', 'src', 'logs', 'job-runs.service.ts'), 'utf8');

const sample = {
  version: 0,
  drive: { enabled: false, keep_copies: 7, updated_at: null, updated_by: null },
  base: {
    schedule: [
      { name: 'sham-db-basebackup', when: 'Daily 02:00', run: 'db-backup.sh full', optional: false, source: 'infra' },
      { name: 'sham-db-basebackup-weekly', when: 'Sunday 02:10', run: 'db-backup.sh weekly', optional: true, source: 'infra' },
      { name: 'sham-db-basebackup-monthly', when: 'Day 1 of the month 02:20', run: 'db-backup.sh monthly', optional: true, source: 'infra' },
      { name: 'sham-db-dump', when: 'Daily 03:00', run: 'db-dump.sh (restic)', optional: true, source: 'infra' },
      { name: 'sham-db-check', when: 'Every 15 minutes', run: 'db-backup-check.sh', optional: false, source: 'infra' },
    ],
    retention_full: { daily: 14, weekly: 8, monthly: 12, source: 'infra' },
    objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: 'infra' },
    last_success: { at: '2026-10-25T00:05:00.000Z', mode: 'full', type: 'full', repos: '1' },
    last_job: { name: 'db_basebackup', started_at: '2026-10-25T00:00:00.000Z', finished_at: '2026-10-25T00:05:00.000Z', outcome: 'ok', error: null },
    within_24h: true,
  },
  drive_copy: {
    last_job: null,
    last_log_at: null,
    ever_succeeded: false,
    provisioning: 'never_run',
    required: [
      { code: 'folder', env: 'DB_DRIVE_FOLDER_ID' },
      { code: 'sa_key', env: 'DB_DRIVE_SA_KEY_FILE' },
      { code: 'enc_key', env: 'DB_DRIVE_ENC_KEY_FILE' },
      { code: 'tmp', env: 'DB_DRIVE_TMP' },
    ],
  },
  alerts: { missing_window_hours: 24, missing_rule: 'backup_missing', late_rule: 'backup_late', check_every_hours: 6 },
};

describe('backup settings (GET /settings/backup)', () => {
  it('the door is GET-only on settings/backup, gated on admin.settings view', () => {
    expect(ctl).toContain(`@Controller("settings/backup")`);
    expect(ctl).toContain('@Get()');
    expect(ctl).not.toMatch(/@(Put|Post|Delete|Patch)\b/);
    expect(ctl).toContain('etagHeader');
    expect(svc).toContain(`requireAdmin("admin.settings", "view")`);
  });

  it('reads only what exists: the backup system values, the backup_ok log rows and the two job runs', () => {
    expect(svc).toContain(`system_values_json('backup')`);
    expect(svc).toContain(`l.source = 'backup'`);
    expect(svc).toContain(`l.context ->> 'event' = 'backup_ok'`);
    expect(svc).toContain(`l.context ->> 'script' = 'db-backup'`);
    expect(svc).toContain(`l.source = 'backup_drive'`);
    expect(svc).toContain('"db_basebackup"');
    expect(svc).toContain('"db_drive_upload"');
    expect(svc).toContain('log_job_runs_read');
  });

  it('never runs a backup, never raises an alert and never reads the server environment', () => {
    expect(svc).not.toContain('backup_missing_check(');
    expect(svc).not.toContain('backup_late_alert(');
    expect(svc).not.toMatch(/spawn|execFile|execSync|pgbackrest/);
    expect(svc).not.toContain('process.env');
    expect(svc).not.toMatch(/CREATE TABLE|ALTER TABLE|GRANT|REVOKE|CREATE FUNCTION/i);
  });

  it('the infra-only schedule, retention and objectives match the installer and the scripts', () => {
    expect(installer).toContain(`unit_timer sham-db-basebackup '*-*-* 02:00:00'`);
    expect(installer).toContain(`unit_timer sham-db-basebackup-weekly 'Sun *-*-* 02:10:00'`);
    expect(installer).toContain(`unit_timer sham-db-basebackup-monthly '*-*-01 02:20:00'`);
    expect(installer).toContain(`unit_timer sham-db-dump '*-*-* 03:00:00'`);
    expect(installer).toContain(`unit_timer sham-db-check '*:0/15'`);
    expect(svc).toContain('Daily 02:00');
    expect(svc).toContain('Sunday 02:10');
    expect(svc).toContain('Day 1 of the month 02:20');
    expect(svc).toContain('Daily 03:00');
    expect(svc).toContain('Every 15 minutes');
    expect(installer).toContain('repo_block 1 "$DB_BACKUP_REPO1" 14');
    expect(installer).toContain('repo_block 3 "$DB_BACKUP_WEEKLY_REPO" 8');
    expect(installer).toContain('repo_block 4 "$DB_BACKUP_MONTHLY_REPO" 12');
    expect(svc).toContain('daily: 14, weekly: 8, monthly: 12');
    expect(backupSh).toContain('RPO 15 minutes');
    expect(backupSh).toContain('RTO 4 hours');
    expect(installer).toContain(`archive_timeout = '5min'`);
    expect(svc).toContain('rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5');
    expect(checkSh).toContain('BACKUP_LATE_HOURS=${BACKUP_LATE_HOURS:-26}');
    expect(missing).toContain(`interval '24 hours'`);
    expect(jobs).toContain('BACKUP_CHECK_EVERY_MS = 6 * 60 * 60_000');
    expect(svc).toContain('missing_window_hours: 24');
    expect(svc).toContain('check_every_hours: 6');
  });

  it('the Drive copy is off by default and the checklist names env vars only, never a value or a key', () => {
    expect(svc).toContain('enabled: value("backup.drive_upload_enabled") === true');
    expect(svc).toContain('keep_copies');
    expect(schema).toContain('provisioning: z.enum(["never_run", "configured", "last_run_failed"])');
    expect(schema).toContain(`{ code: z.string(), env: z.string() }`);
    expect(schema).not.toMatch(/secret|private_key|key_material|password|token/i);
    expect(svc).not.toContain('process.env');
  });

  it('the response schema accepts the read-only DTO and rejects anything extra', () => {
    expect(backupSettingsResponseSchema.safeParse(sample).success).toBe(true);
    expect(backupSettingsResponseSchema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
    expect(
      backupSettingsResponseSchema.safeParse({
        ...sample,
        drive_copy: { ...sample.drive_copy, required: [{ code: 'sa_key', env: 'DB_DRIVE_SA_KEY_FILE', value: '-----BEGIN PRIVATE KEY-----' }] },
      }).success,
    ).toBe(false);
    expect(
      backupSettingsResponseSchema.safeParse({ ...sample, base: { ...sample.base, schedule: [{ name: 'x', when: 'y', run: 'z', optional: false, source: 'db' }] } }).success,
    ).toBe(false);
  });
});
