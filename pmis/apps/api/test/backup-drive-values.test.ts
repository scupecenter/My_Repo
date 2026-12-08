import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8860_backup_drive_values', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '8860_backup_drive_values.sql'), 'utf8');

describe('backup copy to Drive, migration 8860 (DRIVE-1)', () => {
  it('keeps the migration and its db/sql mirror identical', () => {
    expect(mig).toBe(mirror);
  });
  it('only patches the catalogue: both keys, default off and 7, nothing else', () => {
    expect(mig).toContain('"key": "backup.drive_upload_enabled", "kind": "bool", "default": false');
    expect(mig).toContain('"key": "backup.drive_keep_copies", "kind": "int", "min": 1, "max": 60, "default": 7');
    const code = mig.split('\n').filter((l) => !l.startsWith('--')).join('\n');
    expect(code).not.toMatch(/CREATE TABLE|ALTER TABLE|GRANT|REVOKE|POLICY|CREATE ROLE|permission/i);
    expect(mig).toContain('system_values_catalogue has an unexpected shape');
  });
  it('the script keeps the token off the command line, uses a private work folder and authenticated encryption', () => {
    const sh = readFileSync(join(root, 'infra', 'backup', 'db-drive-upload.sh'), 'utf8');
    expect(sh).not.toMatch(/-H "Authorization/);
    expect(sh).toContain('-K "$WORK/curl.cfg"');
    expect(sh).toContain('mktemp -d');
    expect(sh).toMatch(/age -r "\$RCPT"/);
    expect(sh).not.toMatch(/aes-256-cbc/);
    expect(sh).toContain('"group"');
  });
  it('the shell test of the upload script passes (setting off, bad config, failed check, shared folder, good run)', () => {
    const has = (c: string) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
    if (!['bash', 'openssl', 'python3', 'curl'].every(has)) return;
    const out = execFileSync('bash', [join(root, 'infra', 'backup', 'test-db-drive-upload.sh')], { encoding: 'utf8', timeout: 60_000 });
    expect(out).toMatch(/5 cases passed|age is not installed; skipped/);
  });
});
