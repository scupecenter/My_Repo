import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  backupDue, cutoverProgress, cutoverReady, destinationActivatable,
  nextCopyBatch, retentionLocked, validateDestination,
  type StorageDestination,
} from '../src/documents/storage-destination';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312303_con14_storage_backup_destinations.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312303_con14_storage_backup_destinations/migration.sql'),
  'utf8');
const storage = readFileSync(
  join(root, 'apps/api/src/documents/storage.service.ts'), 'utf8');

const dest = (over: Partial<StorageDestination>): StorageDestination => ({
  id: 'x', kind: 'storage', driver: 's3', name: 'MinIO', config: {},
  secret_ref: 'sealed', encryption_key_id: null, schedule: null,
  retention_lock_days: null, is_active: false, last_test_at: null,
  last_test_status: null, last_restore_test_at: null,
  last_restore_test_status: null, ...over,
});

describe('CON-14 storage/scan/backup destinations from Settings', () => {
  it('validates drivers and required fields; secrets never in config', () => {
    expect(validateDestination({ kind: 'storage', driver: 's3',
      config: { endpoint: 'https://minio:9000', bucket: 'docs', access_key_id: 'ak' } }))
      .toEqual([]);
    expect(validateDestination({ kind: 'backup', driver: 'sftp',
      config: { host: 'h', username: 'u', remote_path: '/b' },
      encryption_key_id: 'k1', retention_lock_days: 30 })).toEqual([]);
    expect(validateDestination({ kind: 'backup', driver: 's3',
      config: { endpoint: 'https://x', bucket: 'b', access_key_id: 'a', secret_key: 's' } }))
      .toContain('secret_key must be sealed in the vault, not stored in config');
    expect(validateDestination({ kind: 'scan', driver: 'clamd',
      config: { host: 'clamav', port: 3310 } })).toEqual([]);
    expect(validateDestination({ kind: 'storage', driver: 'sftp', config: {} }).length)
      .toBeGreaterThan(0);
  });

  it('disk to MinIO cut-over only when copy complete and checksum-clean', () => {
    expect(cutoverReady({ total_objects: 50, copied_objects: 50,
      checksum_mismatches: 0, failed_objects: 0 })).toBe(true);
    expect(cutoverReady({ total_objects: 50, copied_objects: 49,
      checksum_mismatches: 0, failed_objects: 0 })).toBe(false);
    expect(cutoverReady({ total_objects: 50, copied_objects: 50,
      checksum_mismatches: 1, failed_objects: 0 })).toBe(false);
    expect(cutoverProgress({ total_objects: 50, copied_objects: 25,
      checksum_mismatches: 0, failed_objects: 0 })).toBe(50);
    expect(nextCopyBatch([1, 2, 3], 2)).toEqual([1, 2]);
  });

  it('activation needs fresh passed Test; retention lock and schedule hold', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    expect(destinationActivatable(dest({
      last_test_status: 'ok', last_test_at: '2026-12-31T11:00:00Z' }), now)).toBe(true);
    expect(destinationActivatable(dest({
      last_test_status: 'ok', last_test_at: '2026-12-29T11:00:00Z' }), now)).toBe(false);
    expect(retentionLocked('2026-12-20T00:00:00Z', 30, now)).toBe(true);
    expect(retentionLocked('2026-10-01T00:00:00Z', 30, now)).toBe(false);
    expect(backupDue('daily', '2026-12-30T11:00:00Z', now)).toBe(true);
    expect(backupDue('weekly', '2026-12-30T11:00:00Z', now)).toBe(false);
  });

  it('ProtectedStorage reads the active driver from Settings', () => {
    expect(storage).toContain('SwitchingObjectStorage');
    expect(storage).toContain('storage_destination_active');
    expect(storage).toContain('refreshStorageFromSettings');
  });

  it('migration+mirror identical; sealed keys, one-time host token, OFF jobs', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('secret_enc');
    expect(sql).not.toContain("'secret_key', d.");
    expect(sql).toContain('host_agent_token_consume');
    expect(sql).toContain('used_at IS NULL');
    expect(sql).toContain('last_restore_test_at');
    expect(sql).toContain('retention_lock_days');
    expect(sql).toContain("'backup_destination_run'");
    expect(sql).toContain("'daily',false");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });
});
