import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AttachmentIntakeGate, AttachmentRejected, applyAttachmentIntakeSettings, resetAttachmentIntakeSettings,
} from '../src/documents/attachment-intake';

/**
 * File protection item 10: every external attachment (mail, Jira, ERP,
 * calendar, e-signature, future sources) passes the one gate before storage:
 * source policy, size, magic bytes, format allowlist, then
 * ProtectedStorage.put (the ClamAV scan point). Nothing refused is stored.
 */
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(128, 0x90)]);

function fakeStore(fail?: string) {
  const puts: { key: string; body: Buffer }[] = [];
  return {
    puts,
    async put(key: string, body: Buffer): Promise<void> {
      if (fail) throw Object.assign(new Error(fail), { code: fail });
      puts.push({ key, body });
    },
  };
}

afterEach(() => resetAttachmentIntakeSettings());

describe('AttachmentIntakeGate', () => {
  it('accepts a clean PDF from Jira and stores it under a random key through put()', async () => {
    const store = fakeStore();
    const gate = new AttachmentIntakeGate(store);
    const r = await gate.accept({ source: 'jira', filename: 'report.pdf', bytes: PDF });
    expect(r.ext).toBe('pdf');
    expect(r.storage_key).toMatch(/^docs\/\d{4}\/\d{2}\/[0-9a-f-]{36}$/);
    expect(r.storage_key).not.toContain('report');
    expect(store.puts).toHaveLength(1);
    expect(store.puts[0]!.body.equals(PDF)).toBe(true);
  });

  it('every named source goes through the same gate', async () => {
    const store = fakeStore();
    const gate = new AttachmentIntakeGate(store);
    for (const source of ['mail', 'jira', 'erp', 'calendar', 'esign', 'other'] as const) {
      const r = await gate.accept({ source, filename: 'a.pdf', bytes: PDF });
      expect(r.source).toBe(source);
    }
    expect(store.puts).toHaveLength(6);
  });

  it('refuses an executable renamed to .pdf by magic bytes, storing nothing', async () => {
    const store = fakeStore();
    const gate = new AttachmentIntakeGate(store);
    await expect(gate.accept({ source: 'erp', filename: 'invoice.pdf', bytes: EXE }))
      .rejects.toMatchObject({ reason: 'executable' });
    expect(store.puts).toHaveLength(0);
  });

  it('refuses a format outside the source allowlist (esign takes PDF only)', async () => {
    const gate = new AttachmentIntakeGate(fakeStore());
    const txt = Buffer.from('plain meeting notes\n');
    await expect(gate.accept({ source: 'esign', filename: 'notes.txt', bytes: txt }))
      .rejects.toMatchObject({ reason: 'format_not_allowed' });
  });

  it('refuses oversize and empty attachments before the scan', async () => {
    const gate = new AttachmentIntakeGate(fakeStore());
    await expect(gate.accept({ source: 'calendar', filename: 'a.pdf', bytes: Buffer.alloc(0) }))
      .rejects.toMatchObject({ reason: 'empty' });
    await expect(gate.accept({ source: 'calendar', filename: 'a.pdf', bytes: PDF, policy: { max_mb: 0 } }))
      .rejects.toBeInstanceOf(AttachmentRejected);
  });

  it('a disabled source is refused from settings, and re-enabling works', async () => {
    const gate = new AttachmentIntakeGate(fakeStore());
    applyAttachmentIntakeSettings({ jira: { enabled: false, max_mb: 25, formats: ['pdf'] } });
    await expect(gate.accept({ source: 'jira', filename: 'a.pdf', bytes: PDF }))
      .rejects.toMatchObject({ reason: 'source_disabled' });
    applyAttachmentIntakeSettings({ jira: { enabled: true, max_mb: 25, formats: ['pdf'] } });
    await expect(gate.accept({ source: 'jira', filename: 'a.pdf', bytes: PDF })).resolves.toMatchObject({ ext: 'pdf' });
  });

  it('malware refused by the scan point inside put() is reported and not stored', async () => {
    const gate = new AttachmentIntakeGate(fakeStore('file_rejected'));
    await expect(gate.accept({ source: 'mail', filename: 'a.pdf', bytes: PDF }))
      .rejects.toMatchObject({ reason: 'malware' });
  });

  it('scanner down (fail-closed) refuses with scan_unavailable', async () => {
    const gate = new AttachmentIntakeGate(fakeStore('malware_scan_unavailable'));
    await expect(gate.accept({ source: 'mail', filename: 'a.pdf', bytes: PDF }))
      .rejects.toMatchObject({ reason: 'scan_unavailable' });
  });
});

describe('no parallel attachment pipeline (guard)', () => {
  it('no module outside the storage layer constructs a raw storage driver', () => {
    const src = join(__dirname, '..', 'src');
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith('.ts')) {
          const text = readFileSync(p, 'utf8');
          if (/new (LocalStorage|S3Storage)\b/.test(text) && !p.endsWith(join('documents', 'storage.service.ts'))) offenders.push(p);
        }
      }
    };
    walk(src);
    expect(offenders).toEqual([]);
  });
});
