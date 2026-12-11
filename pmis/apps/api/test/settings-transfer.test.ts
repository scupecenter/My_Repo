import { describe, expect, it } from 'vitest';
import {
  buildTransferFile, isRedactedPlaceholder, isSecretKey, jsonKind, redactTransferValue,
  transferCountdownRemaining, transferPreviewHash, validateTransferEntries,
  TRANSFER_REDACTED, TRANSFER_SCHEMA_VERSION,
} from '../src/settings/settings-transfer.redact';

/** C1-11 (migration 10302): the full settings export/import (E3). Pure checks; the service applies them. */
describe('settings transfer', () => {
  it('redacts secrets on export and never anything else', () => {
    expect(isSecretKey('integrations.github.webhook_secret')).toBe(true);
    expect(isSecretKey('mail.smtp_password')).toBe(true);
    expect(isSecretKey('reports.row_limit')).toBe(false);
    expect(isSecretKey('ui.identity')).toBe(false);
    expect(redactTransferValue('mail.smtp_password', 'hunter2')).toBe(TRANSFER_REDACTED);
    expect(redactTransferValue('reports.row_limit', 10000)).toBe(10000);
    expect(isRedactedPlaceholder(TRANSFER_REDACTED)).toBe(true);
    expect(isRedactedPlaceholder('hunter2')).toBe(false);
    const file = buildTransferFile(
      [{ key: 'mail.smtp_password', value: 'hunter2', scope: 'global' }, { key: 'reports.row_limit', value: 10000, scope: 'global' }],
      'user-1', 2, new Date('2026-12-12T00:00:00Z'),
    );
    expect(file.schema_version).toBe(TRANSFER_SCHEMA_VERSION);
    expect(file.settings[0]?.value).toBe(TRANSFER_REDACTED);
    expect(file.settings[1]?.value).toBe(10000);
    expect(file.excluded_device_rows).toBe(2);
  });

  it('rejects unknown keys, redacted secrets and type changes, and skips what already matches', () => {
    const known = new Map<string, unknown>([
      ['reports.row_limit', 10000],
      ['mail.smtp_password', 'old-secret'],
      ['reports.hidden', []],
    ]);
    const { to_apply, rejected } = validateTransferEntries([
      { key: 'reports.row_limit', value: 5000, scope: 'global' },
      { key: 'reports.row_limit', value: 5000, scope: 'global' },
      { key: 'reports.nope', value: 1, scope: 'global' },
      { key: 'mail.smtp_password', value: TRANSFER_REDACTED, scope: 'global' },
      { key: 'reports.hidden', value: 'none', scope: 'global' },
      { key: 'reports.retention_days', value: 365, scope: 'global' },
    ], known);
    expect(to_apply.map((c) => c.key)).toEqual(['reports.row_limit']);
    expect(to_apply[0]?.before).toBe(10000);
    expect(rejected.map((r) => r.key)).toEqual(['reports.row_limit', 'reports.nope', 'mail.smtp_password', 'reports.hidden', 'reports.retention_days']);
    expect(rejected.find((r) => r.key === 'mail.smtp_password')?.reason).toContain('re-enter');
    expect(rejected.find((r) => r.key === 'reports.hidden')?.reason).toContain('array');
  });

  it('applies a re-entered secret and a scoped row, and the hash pins the dry-run', () => {
    const known = new Map<string, unknown>([['mail.smtp_password', 'old'], ['reports.row_limit', 10000]]);
    const first = validateTransferEntries([
      { key: 'mail.smtp_password', value: 'new-secret', scope: 'global' },
      { key: 'reports.row_limit', value: 5000, scope: 'project', scope_project: 'PRJ-1' },
    ], known);
    expect(first.to_apply).toHaveLength(2);
    expect(first.to_apply[1]?.scope).toBe('project');
    expect(first.rejected).toHaveLength(0);
    const hash = transferPreviewHash(first.to_apply, first.rejected);
    const changed = validateTransferEntries([{ key: 'reports.row_limit', value: 6000, scope: 'global' }], known);
    expect(transferPreviewHash(changed.to_apply, changed.rejected)).not.toBe(hash);
    expect(transferPreviewHash(first.to_apply, first.rejected)).toBe(hash);
  });

  it('counts the countdown down to zero and never below', () => {
    const at = new Date('2026-12-12T00:00:00Z');
    expect(transferCountdownRemaining(at, new Date('2026-12-12T00:00:00Z'))).toBe(10);
    expect(transferCountdownRemaining(at, new Date('2026-12-12T00:00:07Z'))).toBe(3);
    expect(transferCountdownRemaining(at, new Date('2026-12-12T00:00:10Z'))).toBe(0);
    expect(transferCountdownRemaining(at, new Date('2026-12-12T00:01:00Z'))).toBe(0);
    expect(jsonKind([1])).toBe('array');
    expect(jsonKind({})).toBe('object');
    expect(jsonKind(null)).toBe('null');
  });
});
