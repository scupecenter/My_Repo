import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8860_backup_drive_values', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '8860_backup_drive_values.sql'), 'utf8');
const retire = readFileSync(join(root, 'db', 'sql', '202701021605_backup_screen_provisioning.sql'), 'utf8');

describe('backup copy to Drive, migration 8860 retired by 999952', () => {
  it('keeps the historical migration and its db/sql mirror identical', () => {
    expect(mig).toBe(mirror);
  });
  it('only patches the catalogue: both keys, default off and 7, nothing else', () => {
    expect(mig).toContain('"key": "backup.drive_upload_enabled", "kind": "bool", "default": false');
    expect(mig).toContain('"key": "backup.drive_keep_copies", "kind": "int", "min": 1, "max": 60, "default": 7');
    const code = mig.split('\n').filter((l) => !l.startsWith('--')).join('\n');
    expect(code).not.toMatch(/CREATE TABLE|ALTER TABLE|GRANT|REVOKE|POLICY|CREATE ROLE|permission/i);
    expect(mig).toContain('system_values_catalogue has an unexpected shape');
  });
  it('the retired upload door is gone: no upload script and no shell test for it (#841)', () => {
    expect(existsSync(join(root, 'infra', 'backup', 'db-drive-upload.sh'))).toBe(false);
    expect(existsSync(join(root, 'infra', 'backup', 'test-db-drive-upload.sh'))).toBe(false);
  it('the retired door is gone: no upload script, no system-values switch', () => {
    expect(existsSync(join(root, 'infra', 'backup', 'db-drive-upload.sh'))).toBe(false);
    expect(existsSync(join(root, 'infra', 'backup', 'test-db-drive-upload.sh'))).toBe(false);
    // 999952 removes the dead keys from every layer and the catalogue, and
    // the setup wizard reads the screen activation instead.
    expect(retire).toContain("DELETE FROM public.settings_registry");
    expect(retire).toContain("'backup.drive_upload_enabled', 'backup.drive_keep_copies'");
    expect(retire).toContain('backup_destination');
    const svc = readFileSync(join(root, 'apps', 'api', 'src', 'settings', 'backup-settings.service.ts'), 'utf8');
    expect(svc).not.toContain('drive_upload_enabled');
    expect(svc).toContain('a.destination === "drive"');
  });
});
