import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupSettingsResponseSchema } from '../src/settings/backup-settings.schema';

/**
 * Settings > Data > Backup (audit P14, gap 12): GET /settings/backup is a read-only status door over what already
 * exists (system_values_json('backup') 8860, the System Log, log_job_runs_read). The activation routes beside it
 * (migration 12422) are the write side: destination/schedule/retention settings, a real pg_dump run and the
 * scratch-database restore drill, all gated on admin.settings edit in the activation service. Pure checks, no
 * database.
 */
const root = join(__dirname, '..', '..', '..');
const src = (f: string) => readFileSync(join(root, 'apps', 'api', 'src', 'settings', f), 'utf8');
const svc = src('backup-settings.service.ts');
const ctl = src('backup-settings.controller.ts');
const activation = src('backup-activation.service.ts');
const schema = src('backup-settings.schema.ts');
const installer = readFileSync(join(root, 'tools', 'install', 'install-db-backup.sh'), 'utf8');
const backupSh = readFileSync(join(root, 'infra', 'backup', 'db-backup.sh'), 'utf8');
const checkSh = readFileSync(join(root, 'infra', 'backup', 'db-backup-check.sh'), 'utf8');
const missing = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '0240_backup_missing_alert', 'migration.sql'), 'utf8');
const jobs = readFileSync(join(root, 'apps', 'api', 'src', 'jobs', 'job-runs.service.ts'), 'utf8');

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
    last_success: { at: '2026-10-25T00:05:00.000Z', mode: 'full', type: 'full', repos: '1', source: 'infra' },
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
  it('the status door is GET on settings/backup, gated on admin.settings view; writes are the activation routes only', () => {
    expect(ctl).toContain(`@Controller("settings/backup")`);
    expect(ctl).toContain('@Get()');
    expect(ctl).toContain('@Get("activation")');
    expect(ctl).toContain('@Put("activation")');
    expect(ctl).toContain('@Post("activation/test")');
    expect(ctl).toContain('@Post("activation/run")');
    expect(ctl).toContain('@Post("restore/test")');
    expect(ctl).toContain('@Post("restore/run")');
    expect(ctl).not.toMatch(/@(Delete|Patch)\b/);
    expect(ctl).toContain('etagHeader');
    expect(svc).toContain(`requireAdmin("admin.settings", "view")`);
    // Every activation write and the restore drill demand edit, never view alone.
    expect(activation.match(/requireAdmin\('admin\.settings', 'edit'\)/g)?.length).toBeGreaterThanOrEqual(5);
    expect(activation).toContain(`requireAdmin('admin.settings', 'view')`);
  });

  it('the activation run records last_run and never forges the server-scripts backup_ok row; the drill is scratch-only', () => {
    // Source `backup` in the System Log is reserved to the server backup scripts
    // (migration 0153 refuses it from the API role): the activation service must
    // not write it, its own record is backup_activation_touch last_run/last_restore.
    expect(activation).toContain('backup_activation_touch');
    expect(activation).not.toContain('log_system_write');
    expect(activation).not.toContain('backup_ok');
    // The restore drill never overwrites the live database.
    expect(activation).toContain('CREATE DATABASE');
    expect(activation).toContain('DROP DATABASE IF EXISTS');
    expect(activation).toContain("confirm: z.literal('RESTORE')");
  });

  it('reads only what exists: the backup system values, the unified last success and the two job runs', () => {
    expect(svc).toContain(`system_values_json('backup')`);
    // One last-success source (12422): the page, the sales status and the missing-backup alert
    // share backup_last_success(), so a Settings backup is seen everywhere the server backup is.
    expect(svc).toContain('backup_last_success()');
    expect(svc).not.toContain(`l.context ->> 'event' = 'backup_ok'`);
    expect(svc).toContain(`l.source = 'backup_drive'`);
    expect(svc).toContain('"db_basebackup"');
    expect(svc).toContain('"db_drive_upload"');
    expect(svc).toContain('log_job_runs_read');
    const activationMigration = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '12422_backup_activation', 'migration.sql'), 'utf8');
    expect(activationMigration).toContain('CREATE OR REPLACE FUNCTION backup_last_success()');
    expect(activationMigration).toContain('CREATE OR REPLACE FUNCTION backup_missing_check()');
    expect(activationMigration).toContain('public.backup_last_success()');
    expect(activationMigration).toContain(`s.value -> 'last_run' ->> 'ok' = 'true'`);
    // Proof gate and tie-break: checksum + size above zero + destination, server source wins a tie.
    expect(activationMigration).toContain(`'checksum' ~ '^[0-9a-f]{64}$'`);
    expect(activationMigration).toContain(`'size_bytes' ~ '^[1-9][0-9]*$'`);
    expect(activationMigration).toContain(`ORDER BY at DESC, (source = 'infra') DESC`);
  });

  it('the installer grants the drill its scratch-database permission and the service probes it read-only', () => {
    const ubuntu = readFileSync(join(root, 'tools', 'install', 'install-ubuntu.sh'), 'utf8');
    const docker = readFileSync(join(root, 'infra', 'docker', 'migrate.sh'), 'utf8');
    expect(ubuntu).toContain('ALTER ROLE sham_app CREATEDB');
    expect(docker).toContain('ALTER ROLE pmis_app CREATEDB');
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

  it('the infra-only schedule, retention and objectives match the installer and the scripts', () => {
    expect(installer).toContain(`unit_timer $SYSTEM_DB_JOB_PREFIX-basebackup '*-*-* 02:00:00'`);
    expect(installer).toContain(`unit_timer $SYSTEM_DB_JOB_PREFIX-basebackup-weekly 'Sun *-*-* 02:10:00'`);
    expect(installer).toContain(`unit_timer $SYSTEM_DB_JOB_PREFIX-basebackup-monthly '*-*-01 02:20:00'`);
    expect(installer).toContain(`unit_timer $SYSTEM_DB_JOB_PREFIX-dump '*-*-* 03:00:00'`);
    expect(installer).toContain(`unit_timer $SYSTEM_DB_JOB_PREFIX-check '*:0/15'`);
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
