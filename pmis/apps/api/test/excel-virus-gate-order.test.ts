import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Xlsx from './workbook';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProblemException } from '../src/common/problem';
import { resetExcelSecuritySettings } from '../src/imports/excel-security';
import { resetExcelRateLimit } from '../src/imports/excel-upload-gate';
import { extractGuardedWorkbook, openWorkbook } from '../src/imports/import-runner';
import { configureScanConfig } from '../src/common/scan-config';
import { EICAR, startFakeClamd, type FakeClamd } from './fake-clamd';
import { ClamdScanner, registerSettingsScanner } from '../src/documents/clamav';

/**
 * Item 3 (Ahmed 2026-12-16): the virus scan runs before the Excel parser on every import path.
 * These tests drive the two shared doors every import surface uses — `openWorkbook` (template,
 * structure, staff and profile imports) and `extractGuardedWorkbook` (Master upload and the
 * stored-file re-read at apply) — against a fake clamd speaking the real INSTREAM protocol.
 * The infected payload is deliberately not a zip at all: if the guard, the isolated reader or any
 * parser touched it before the scan, the refusal would be `not_xlsx`, never `malware`.
 */
describe('virus scan before the Excel parser (item 3)', () => {
  let clamd: FakeClamd;
  let sockDir: string;
  const scanOff = { mode: 'off', host: '127.0.0.1', port: 3310, timeoutMs: 5000, onFailure: 'fail_closed' } as const;

  beforeAll(async () => {
    resetExcelSecuritySettings(); // defaults: virus_scan_required, fail_closed, worker on
    sockDir = mkdtempSync(join(tmpdir(), 'sham-item3-clamd-'));
    clamd = await startFakeClamd(join(sockDir, 'clamd.sock'));
    configureScanConfig({ mode: 'clamd', socket: clamd.socketPath, host: '127.0.0.1', port: 3310, timeoutMs: 5000, onFailure: 'fail_closed' });
    // Packages 30/58: zero env activation; the gate uses the one Settings
    // scanner registered by storage (here the fake clamd over its socket).
    registerSettingsScanner(new ClamdScanner({ socket: clamd.socketPath, timeoutMs: 10000 }));
  });

  afterAll(async () => {
    configureScanConfig({ ...scanOff });
    registerSettingsScanner(null);
    await clamd.close();
    rmSync(sockDir, { recursive: true, force: true });
  });

  beforeEach(() => resetExcelRateLimit());

  const door = (audited: string[]) => async (code: string, detail: string): Promise<never> => {
    audited.push(code);
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
  };

  it('an infected upload is refused as malware by openWorkbook, before guard, worker or parser', async () => {
    const audited: string[] = [];
    const scansBefore = clamd.scans;
    await expect(openWorkbook(
      { originalname: 'filled-template.xlsx', buffer: Buffer.from(EICAR) },
      door(audited),
      { guardFallback: 'The file is not accepted.', gate: { userId: 'item3-u1', source: 'template-import' } },
    )).rejects.toMatchObject({ code: 'file_rejected', opts: { extra: { reason: 'malware' } } });
    expect(audited).toEqual(['malware']); // never not_xlsx: the guard/parser never saw the bytes
    expect(clamd.scans).toBe(scansBefore + 1);
  });

  it('an infected stored file is refused as malware by extractGuardedWorkbook, before the isolated reader', async () => {
    const audited: string[] = [];
    const scansBefore = clamd.scans;
    await expect(extractGuardedWorkbook(
      { originalname: 'Site Master.xlsx', buffer: Buffer.from(EICAR) },
      door(audited),
      {
        guardFallback: 'The file is not accepted.',
        gate: { userId: 'item3-u2', source: 'master-import', skipRateLimit: true },
      },
    )).rejects.toMatchObject({ code: 'file_rejected', opts: { extra: { reason: 'malware' } } });
    expect(audited).toEqual(['malware']);
    expect(clamd.scans).toBe(scansBefore + 1);
  });

  it('a clean but unreadable file passes the scan first and only then meets the guard', async () => {
    const audited: string[] = [];
    const scansBefore = clamd.scans;
    await expect(openWorkbook(
      { originalname: 'broken.xlsx', buffer: Buffer.from('not a zip') },
      door(audited),
      { guardFallback: 'The file is not accepted.', gate: { userId: 'item3-u3', source: 'template-import' } },
    )).rejects.toMatchObject({ code: 'template_rejected', opts: { extra: { reason: 'not_xlsx' } } });
    expect(audited).toEqual(['not_xlsx']);
    expect(clamd.scans).toBe(scansBefore + 1); // scanned clean, then refused by the guard
  });

  it('a clean workbook is scanned, extracted in the isolated reader and opened', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').addRow(['Site ID', 'Name']);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const audited: string[] = [];
    const scansBefore = clamd.scans;
    const opened = await openWorkbook(
      { originalname: 'clean.xlsx', buffer },
      door(audited),
      { guardFallback: 'The file is not accepted.', gate: { userId: 'item3-u4', source: 'template-import' } },
    );
    expect(opened.worksheets.map((w) => w.name)).toEqual(['Data']);
    expect(audited).toEqual([]);
    expect(clamd.scans).toBe(scansBefore + 1);
  }, 30000);
});
