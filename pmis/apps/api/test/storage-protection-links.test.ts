import { afterEach, describe, expect, it } from 'vitest';
import { storageDirProblem } from '../src/config/config';
import { mintDownloadLink, verifyDownloadLink } from '../src/documents/download-link';
import { attachmentHeader } from '../src/documents/naming';
import { purgeByRetention } from '../src/documents/storage-maintenance';
import {
  applyStorageProtectionSettings, resetStorageProtectionSettings, storageProtectionSettings,
  STORAGE_PROTECTION_DEFAULTS,
} from '../src/documents/storage-protection-settings';
import type { MetaStore, ProtectedStorage } from '../src/documents/storage.service';

/**
 * File protection item 9: random storage names (newObjectKey, covered in
 * storage-protection.test.ts), no execution from the storage tree, safe
 * download through short signed links, and retention/auto-delete by setting.
 */
const SECRET = 'a'.repeat(64);
const FILE = '123e4567-e89b-12d3-a456-426614174000';

afterEach(() => resetStorageProtectionSettings());

describe('signed download links', () => {
  it('a minted link verifies for its file until expiry', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    const { token, expires_at } = mintDownloadLink(SECRET, FILE, 15, now);
    expect(expires_at).toBe('2026-12-16T10:15:00.000Z');
    const v = verifyDownloadLink(SECRET, token, new Date('2026-12-16T10:14:00Z'));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.payload.file_id).toBe(FILE);
    expect(token).not.toContain('docs/'); // the storage key never appears
  });
  it('an expired link is refused', () => {
    const { token } = mintDownloadLink(SECRET, FILE, 15, new Date('2026-12-16T10:00:00Z'));
    expect(verifyDownloadLink(SECRET, token, new Date('2026-12-16T10:16:00Z'))).toEqual({ ok: false, reason: 'expired' });
  });
  it('a retargeted or tampered link is refused', () => {
    const { token } = mintDownloadLink(SECRET, FILE, 15);
    const [body, sig] = token.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ file_id: 'other', exp: 9999999999, nonce: 'x', purpose: 'download' })).toString('base64url');
    expect(verifyDownloadLink(SECRET, `${forged}.${sig}`)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyDownloadLink(SECRET, `${body}.${sig.slice(0, -2)}aa`)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyDownloadLink('b'.repeat(64), token)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyDownloadLink(SECRET, 'nonsense')).toEqual({ ok: false, reason: 'malformed' });
  });
  it('ttl is clamped to 1..1440 minutes', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    expect(mintDownloadLink(SECRET, FILE, 99999, now).expires_at).toBe('2026-12-17T10:00:00.000Z');
    expect(mintDownloadLink(SECRET, FILE, 0, now).expires_at).toBe('2026-12-16T10:15:00.000Z');
  });
});

describe('safe download name', () => {
  it('attachment header strips path, quotes and leading dots', () => {
    expect(attachmentHeader('../../etc/passwd')).toBe('attachment; filename="_._etc_passwd"');
    expect(attachmentHeader('..')).toBe('attachment; filename="download"');
    expect(attachmentHeader('a"b.html')).toBe('attachment; filename="a_b.html"');
  });
});

describe('storage directory outside the web root', () => {
  it('accepts a private directory, refuses web roots', () => {
    expect(storageDirProblem('./storage')).toBeNull();
    expect(storageDirProblem('/var/lib/sham/storage')).toBeNull();
    expect(storageDirProblem('apps/web/dist/storage')).not.toBeNull();
    expect(storageDirProblem('/var/www/html/files')).not.toBeNull();
    expect(storageDirProblem('public/uploads')).not.toBeNull();
  });
});

describe('retention / auto-delete setting', () => {
  const meta = (keys: string[]): MetaStore => ({ retentionCandidates: async () => keys } as unknown as MetaStore);
  const store = (removed: string[]): ProtectedStorage => ({
    remove: async (k: string) => { removed.push(k); },
  } as unknown as ProtectedStorage);

  it('defaults: auto-delete off, keep forever, 15-minute links', () => {
    expect(storageProtectionSettings()).toEqual(STORAGE_PROTECTION_DEFAULTS);
  });
  it('purge is skipped while auto-delete is off or retention is 0', async () => {
    const removed: string[] = [];
    expect(await purgeByRetention(meta(['docs/2026/01/x']), store(removed), storageProtectionSettings()))
      .toEqual({ done: 0, failed: 0, skipped: true });
    applyStorageProtectionSettings({ auto_delete_enabled: true, retention_days: 0 });
    expect((await purgeByRetention(meta(['docs/2026/01/x']), store(removed), storageProtectionSettings())).skipped).toBe(true);
    expect(removed).toEqual([]);
  });
  it('enabled with a retention period: selector keys are deleted, failures counted', async () => {
    applyStorageProtectionSettings({ auto_delete_enabled: true, retention_days: 90, purge_batch: 2 });
    const removed: string[] = [];
    const flaky = {
      remove: async (k: string) => { if (k.endsWith('bad')) throw new Error('io'); removed.push(k); },
    } as unknown as ProtectedStorage;
    const r = await purgeByRetention(meta(['docs/2026/01/a', 'docs/2026/01/bad']), flaky, storageProtectionSettings());
    expect(r).toEqual({ done: 1, failed: 1, skipped: false });
    expect(removed).toEqual(['docs/2026/01/a']);
  });
  it('out-of-range saved values keep the defaults', () => {
    applyStorageProtectionSettings({ download_link_ttl_minutes: 99999, retention_days: -5, purge_batch: 0 });
    expect(storageProtectionSettings().download_link_ttl_minutes).toBe(15);
    expect(storageProtectionSettings().retention_days).toBe(0);
    expect(storageProtectionSettings().purge_batch).toBe(200);
  });
});
