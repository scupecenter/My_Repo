import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupSettingsResponseSchema } from '../src/settings/backup-settings.schema';

/**
 * Settings > Data > Backup: GET /settings/backup is a read-only status door over the screen
 * configuration (backup_activation_json(), the unified last success,
 * log_job_runs_read for the pgBackRest job). The activation routes are the only write side: pg_dump destination,
 * pgBackRest point-in-time repositories and the restic stored-files repository are prepared,
 * activated and scheduled there (migration 999952), all gated on admin.settings edit. There is
 * no backup sub-installer, no server file an admin edits and no backup timer. Pure checks.
 */
const root = join(__dirname, '..', '..', '..');
const src = (f: string) => readFileSync(join(root, 'apps', 'api', 'src', 'settings', f), 'utf8');
const svc = src('backup-settings.service.ts');
const ctl = src('backup-settings.controller.ts');
const activation = src('backup-activation.service.ts');
const schema = src('backup-settings.schema.ts');
const installer = readFileSync(join(root, 'tools', 'install', 'install-ubuntu.sh'), 'utf8');
const helper = readFileSync(join(root, 'infra', 'backup', 'backup-provision.py'), 'utf8');
const backupSh = readFileSync(join(root, 'infra', 'backup', 'db-backup.sh'), 'utf8');
const checkSh = readFileSync(join(root, 'infra', 'backup', 'db-backup-check.sh'), 'utf8');
const missing = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '0240_backup_missing_alert', 'migration.sql'), 'utf8');
const jobs = readFileSync(join(root, 'apps', 'api', 'src', 'jobs', 'job-runs.service.ts'), 'utf8');

const sample = {
  version: 0,
  drive: { enabled: false, keep_copies: 7, updated_at: null, updated_by: null },
  base: {
    schedule: [
      { name: 'db-dump', when: 'Daily 02:00', run: 'pg_dump to the screen destination', optional: false, source: 'settings' },
      { name: 'db-basebackup', when: 'Daily 02:00', run: 'pgBackRest full backup', optional: false, source: 'settings' },
      { name: 'db-basebackup-weekly', when: 'Sunday 02:00', run: 'pgBackRest weekly copy', optional: true, source: 'settings' },
      { name: 'db-basebackup-monthly', when: 'Day 1 of the month 02:00', run: 'pgBackRest monthly copy', optional: true, source: 'settings' },
      { name: 'files-backup', when: 'Daily 02:00', run: 'restic stored-files snapshot', optional: false, source: 'settings' },
      { name: 'db-check', when: 'Every 15 minutes', run: 'WAL archive and backup age check', optional: false, source: 'settings' },
    ],
    retention_full: { daily: 14, weekly: 8, monthly: 12, source: 'settings' },
    objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: 'settings' },
    last_success: { at: '2026-10-25T00:05:00.000Z', mode: 'full', type: 'full', repos: '1', source: 'pitr' },
    last_job: { name: 'db_basebackup', started_at: '2026-10-25T00:00:00.000Z', finished_at: '2026-10-25T00:05:00.000Z', outcome: 'ok', error: null },
    within_24h: true,
  },
  drive_copy: {
    last_job: null,
    last_log_at: null,
    ever_succeeded: false,
    provisioning: 'never_run',
    required: [
      { code: 'folder', screen: 'Settings > Backup > Activation: Drive folder id', label_en: 'Drive folder id (entered on screen)', label_ar: 'x' },
      { code: 'sa_key', screen: 'Settings > Backup > Activation: service account email + sealed private key', label_en: 'Service account email and sealed private key (entered on screen)', label_ar: 'x' },
      { code: 'schedule', screen: 'Settings > Backup > Activation: schedule hour, retention, enable/delete', label_en: 'Schedule, retention, activation and delete (on screen)', label_ar: 'x' },
    ],
  },
  alerts: { missing_window_hours: 24, missing_rule: 'backup_missing', late_rule: 'backup_late', check_every_hours: 6 },
};

describe('backup settings (GET /settings/backup)', () => {
  it('the status door is GET on settings/backup, gated on admin.settings view; writes are the activation routes only', () => {
    expect(ctl).toContain(`@Controller("settings/backup")`);
    expect(ctl).toContain('@Get()');
    expect(ctl).toContain('@Get("activation")');
    expect(ctl).toContain('@Put("activation")');
    expect(ctl).toContain('@Post("activation/test")');
    expect(ctl).toContain('@Post("activation/run")');
    expect(ctl).toContain('@Post("restore/test")');
    expect(ctl).toContain('@Post("restore/run")');
    expect(ctl).not.toMatch(/@Patch\b/); // Delete is the activation connection delete only
    expect(ctl).toContain('etagHeader');
    expect(svc).toContain(`requireAdmin("admin.settings", "view")`);
    // Every activation write and the restore drill demand edit, never view alone.
    expect(activation.match(/requireAdmin\('admin\.settings', 'edit'\)/g)?.length).toBeGreaterThanOrEqual(5);
    expect(activation).toContain(`requireAdmin('admin.settings', 'view')`);
  });

  it('the activation run records last_run and never forges the base-backup backup_ok row; the drill is scratch-only', () => {
    // Source `backup` in the System Log is reserved to the base-backup script
    // run by the provisioning helper (migration 0153 refuses it from the API
    // role): the activation service records its own outcomes instead.
    expect(activation).toContain('backup_activation_touch');
    expect(activation).not.toContain('log_system_write');
    expect(activation).not.toContain('backup_ok');
    // The restore drill never overwrites the live database.
    expect(activation).toContain('CREATE DATABASE');
    expect(activation).toContain('DROP DATABASE IF EXISTS');
    expect(activation).toContain("confirm: z.literal('RESTORE')");
  });

  it('reads only what exists: the screen activation, the unified last success and the base-backup job', () => {
    // The retired Drive door (system-values switch + upload script job/log)
    // is never read again; Drive is a destination of the activation.
    expect(svc).not.toContain(`system_values_json('backup')`);
    expect(svc).not.toContain('drive_upload_enabled');
    expect(svc).not.toContain('db_drive_upload');
    expect(svc).not.toContain(`l.source = 'backup_drive'`);
    expect(svc).toContain('a.destination === "drive"');
    // One last-success source (12422): the page, the sales status and the missing-backup alert
    // share backup_last_success(), so a Settings backup is seen everywhere the server backup is.
    expect(svc).toContain('backup_last_success()');
    expect(svc).not.toContain(`l.context ->> 'event' = 'backup_ok'`);
    expect(svc).toContain('"db_basebackup"');
    expect(svc).toContain('log_job_runs_read');
    expect(svc).toContain('backup_activation_json()');
    const provisionMigration = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '202701021605_backup_screen_provisioning', 'migration.sql'), 'utf8');
    expect(provisionMigration).toContain('CREATE OR REPLACE FUNCTION public.backup_last_success()');
    expect(provisionMigration).toContain(`'pitr'::text AS source`);
    expect(provisionMigration).toContain(`s.value -> 'last_run' ->> 'ok' = 'true'`);
    // Proof gate and tie-break: checksum + size above zero + destination, pitr wins a tie.
    expect(provisionMigration).toContain(`'checksum' ~ '^[0-9a-f]{64}$'`);
    expect(provisionMigration).toContain(`'size_bytes' ~ '^[1-9][0-9]*$'`);
    expect(provisionMigration).toContain(`ORDER BY at DESC, (source = 'pitr') DESC`);
    expect(provisionMigration).toContain('backup_provision_config_save');
    expect(provisionMigration).toContain('files_provisioned');
  });

  it('the drill scratch-database permission comes from the migration/screen and the service probes it read-only', () => {
    const grant = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '202701021604_backup_screen_activation', 'migration.sql'), 'utf8');
    expect(grant).toContain('backup_drill_grant');
    expect(grant).toContain('CREATEDB');
    expect(activation).toContain('enableRestoreDrill');
    expect(activation).toContain('rolsuper OR rolcreatedb');
    expect(activation).toContain('scratchCapability');
    expect(activation).toContain('A restore drill is already running.');
    // The scratch database holds restored real data: PUBLIC connect is revoked before the restore.
    expect(activation).toContain('REVOKE CONNECT ON DATABASE');
    expect(activation.indexOf('REVOKE CONNECT ON DATABASE')).toBeLessThan(activation.indexOf("'pg_restore', [...pg.args, '-d', scratch"));
    // The contract names every status the two If-Match writes produce: missing If-Match is 428,
    // stale is 412, and an unconfigured encryption key is 400 (common/etag.ts, the save services).
    const contract = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');
    for (const path of ['/settings/backup/activation:', '/settings/storage:']) {
      const block = contract.slice(contract.indexOf(`  ${path}`), contract.indexOf('  /settings/', contract.indexOf(`  ${path}`) + 10));
      expect(block, path).toContain("'428': { $ref: '#/components/responses/PreconditionRequired' }");
      expect(block, path).toContain("'400': { $ref: '#/components/responses/BadRequest' }");
    }
  });

  it('never runs a backup, never raises an alert and never reads the server environment', () => {
    expect(svc).not.toContain('backup_missing_check(');
    expect(svc).not.toContain('backup_late_alert(');
    expect(svc).not.toMatch(/spawn|execFile|execSync|pgbackrest/);
    expect(svc).not.toContain('process.env');
    expect(svc).not.toMatch(/CREATE TABLE|ALTER TABLE|GRANT|REVOKE|CREATE FUNCTION/i);
  });

  it('the screen schedule, retention and objectives match the helper and the one scheduler', () => {
    // No second door: the manual sub-installers and backup timers are gone.
    for (const gone of [
      join(root, 'tools', 'install', 'install-db-backup.sh'),
      join(root, 'tools', 'install', 'install-file-backup.sh'),
      join(root, 'infra', 'backup', 'db-dump.sh'),
      join(root, 'infra', 'backup', 'files-backup.sh'),
      join(root, 'infra', 'backup', 'db-drive-upload.sh'),
      join(root, 'infra', 'templates', 'db-job.timer.tpl'),
      join(root, 'infra', 'templates', 'files-backup.timer.tpl'),
    ]) expect(existsSync(gone), gone).toBe(false);
    // The installer only places dormant tools and the path unit.
    expect(installer).toContain('pgbackrest restic');
    expect(installer).toContain('backup-provision.py');
    expect(installer).toContain('backup-provision.path');
    expect(installer).not.toMatch(/stanza-create|archive_mode|restic init/);
    // The status schedule is built from the screen hour and enabled copies.
    expect(svc).toContain('pg_dump to the screen destination');
    expect(svc).toContain('pgBackRest full backup');
    expect(svc).toContain('pgBackRest weekly copy');
    expect(svc).toContain('pgBackRest monthly copy');
    expect(svc).toContain('restic stored-files snapshot');
    expect(svc).toContain('Every 15 minutes');
    expect(svc).toContain('retention_full: { daily: a.retention_copies, weekly: 8, monthly: 12');
    expect(svc).toContain('rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5');
    // The helper validates requests, keeps retention and archives WAL.
    expect(helper).toContain('validate_request');
    expect(helper).toContain('RETENTION = {"1": 14, "2": 14, "3": 8, "4": 12}');
    expect(helper).toContain("archive_timeout = '5min'");
    expect(helper).toContain('stanza-create');
    // Per-repository SFTP fingerprints are mandatory and verified before
    // known_hosts is written; the purge action removes keys and secrets.
    expect(helper).toContain('sftp_host_fingerprints');
    expect(helper).toContain('its own host key fingerprint is required');
    expect(helper.indexOf('verified = [ln for ln in scanned')).toBeLessThan(helper.indexOf('"/var/lib/postgresql/.ssh/known_hosts",'));
    expect(helper).toContain('def purge(self, req)');
    expect(activation).toContain('pitr_sftp_host_fingerprints');
    expect(activation).toContain('backup_activation_save_all');
    expect(activation).not.toContain('BACKUP_PROVISION_DIR');
    expect(activation).toContain('screenBackupDue');
    expect(activation).toContain('provisionRequest');
    expect(activation).toContain('runFilesBackup');
    expect(backupSh).toContain('RPO 15 minutes');
    expect(backupSh).toContain('RTO 4 hours');
    expect(checkSh).toContain('LATE_HOURS=26');
    expect(missing).toContain(`interval '24 hours'`);
    expect(jobs).toContain('BACKUP_CHECK_EVERY_MS = 6 * 60 * 60_000');
    expect(svc).toContain('missing_window_hours: 24');
    expect(svc).toContain('check_every_hours: 6');
  });

  it('the Drive destination is off by default and the checklist names screen fields only, never a value or a key', () => {
    expect(svc).toContain('const driveOn = a.enabled && a.destination === "drive"');
    expect(svc).toContain('keep_copies: a.retention_copies');
    expect(schema).toContain('provisioning: z.enum(["never_run", "configured", "last_run_failed"])');
    expect(schema).toContain('code: z.string(), screen: z.string()');
    expect(schema).not.toMatch(/secret|private_key|key_material|password|token/i);
    expect(svc).not.toContain('process.env');
  });

  it('the response schema accepts the read-only DTO and rejects anything extra', () => {
    expect(backupSettingsResponseSchema.safeParse(sample).success).toBe(true);
    expect(backupSettingsResponseSchema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
    expect(
      backupSettingsResponseSchema.safeParse({
        ...sample,
        drive_copy: { ...sample.drive_copy, required: [{ code: 'sa_key', screen: 'Settings > Backup', label_en: 'x', label_ar: 'x', value: '-----BEGIN PRIVATE KEY-----' }] },
      }).success,
    ).toBe(false);
    expect(
      backupSettingsResponseSchema.safeParse({ ...sample, base: { ...sample.base, schedule: [{ name: 'x', when: 'y', run: 'z', optional: false, source: 'db' }] } }).success,
    ).toBe(false);
  });
});
