import { deflateRawSync } from 'node:zlib';
import * as Xlsx from './workbook';
import { describe, expect, it } from 'vitest';
import { guardXlsx } from '../src/imports/xlsx-guard';
import { EXCEL_SECURITY_DEFAULTS, normalizeExcelSecurity } from '../src/imports/excel-security';

/** A minimal zip whose entries can repeat or carry hostile names, to test the guard without a real workbook. */
function zip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = deflateRawSync(e.data);
    const name = Buffer.from(e.name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const base = [
  { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
  { name: 'xl/workbook.xml', data: Buffer.from('<workbook><sheets><sheet name="Data" sheetId="1"/></sheets></workbook>') },
  { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>') },
];

describe('excel security settings (item 8 defaults and bounds)', () => {
  it('defaults keep the existing 5 MiB / 40 MiB budgets and the worker and scan on', () => {
    expect(EXCEL_SECURITY_DEFAULTS.max_file_bytes).toBe(5 * 1024 * 1024);
    expect(EXCEL_SECURITY_DEFAULTS.max_uncompressed_bytes).toBe(40 * 1024 * 1024);
    expect(EXCEL_SECURITY_DEFAULTS.worker_enabled).toBe(true);
    expect(EXCEL_SECURITY_DEFAULTS.virus_scan_required).toBe(true);
    expect(EXCEL_SECURITY_DEFAULTS.scan_failure).toBe('fail_closed');
  });

  it('normalising clamps out-of-bound values and drops unknown keys', () => {
    const s = normalizeExcelSecurity({ max_sheets: 99999, worker_memory_mb: 1, rate_limit_per_minute: -5, nope: true });
    expect(s.max_sheets).toBe(512);
    expect(s.worker_memory_mb).toBe(64);
    expect(s.rate_limit_per_minute).toBe(0);
    // Item 6: processor budget never above the wall budget; resident ceiling above the heap cap.
    const w = normalizeExcelSecurity({ worker_timeout_ms: 2000, worker_cpu_ms: 999999, worker_memory_mb: 1024, worker_rss_mb: 128, worker_max_concurrent: 99, worker_queue_max: -1 });
    expect(w.worker_cpu_ms).toBe(2000);
    expect(w.worker_rss_mb).toBe(1088);
    expect(w.worker_max_concurrent).toBe(16);
    expect(w.worker_queue_max).toBe(0);
    expect(normalizeExcelSecurity(null)).toEqual(EXCEL_SECURITY_DEFAULTS);
  });

  it('compatible-version acceptance is on by default with a bounded lag (item 8)', () => {
    expect(EXCEL_SECURITY_DEFAULTS.accept_compatible_versions).toBe(true);
    expect(EXCEL_SECURITY_DEFAULTS.compatible_version_lag).toBe(5);
    expect(normalizeExcelSecurity({ compatible_version_lag: 999 }).compatible_version_lag).toBe(100);
    expect(normalizeExcelSecurity({ accept_compatible_versions: false }).accept_compatible_versions).toBe(false);
  });

  it('the file-size limit comes from the settings, not only from an explicit caller limit (item 8)', async () => {
    const { applyExcelSecuritySettings, resetExcelSecuritySettings } = await import('../src/imports/excel-security');
    applyExcelSecuritySettings({ max_file_bytes: 1024 });
    const big = zip(base.map((e) => e.name.endsWith('sheet1.xml')
      ? { ...e, data: Buffer.from(`<worksheet><sheetData><row r="1"><c r="A1"><v>${Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 2654435761) % 251)).toString('base64')}</v></c></row></sheetData></worksheet>`) }
      : e));
    expect(big.length).toBeGreaterThan(1024);
    try {
      expect(guardXlsx('a.xlsx', big)).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    } finally { resetExcelSecuritySettings(); }
    expect(guardXlsx('a.xlsx', zip(base))).toEqual({ ok: true });
  });
});

describe('xlsx guard allowlist, XXE, duplicates and limits (item 5)', () => {
  it('accepts an allowlisted package', () => {
    expect(guardXlsx('a.xlsx', zip(base))).toEqual({ ok: true });
  });

  it('refuses a part that is not on the allowlist', () => {
    const pkg = zip([...base, { name: 'xl/connections.xml', data: Buffer.from('<connections/>') }]);
    expect(guardXlsx('a.xlsx', pkg)).toMatchObject({ ok: false, reason: 'not_xlsx' });
    const ole = zip([...base, { name: 'xl/embeddings/oleObject1.bin', data: Buffer.from('x') }]);
    expect(guardXlsx('a.xlsx', ole)).toMatchObject({ ok: false, reason: 'macros_not_allowed' });
  });

  it('refuses duplicate parts, including case variants, and traversal paths', () => {
    const dup = zip([...base, { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') }]);
    expect(guardXlsx('a.xlsx', dup).ok).toBe(false);
    const dupCase = zip([...base, { name: 'XL/Workbook.xml', data: Buffer.from('<workbook/>') }]);
    expect(guardXlsx('a.xlsx', dupCase).ok).toBe(false);
    const trav = zip([...base, { name: '../evil.xml', data: Buffer.from('<x/>') }]);
    expect(guardXlsx('a.xlsx', trav).ok).toBe(false);
  });

  it('refuses XXE declarations and stylesheet instructions in any XML part', () => {
    const xxe = zip([
      base[0]!,
      { name: 'xl/workbook.xml', data: Buffer.from('<?xml version="1.0"?><!DOCTYPE workbook [<!ENTITY x SYSTEM "file:///etc/passwd">]><workbook/>') },
    ]);
    expect(guardXlsx('a.xlsx', xxe)).toMatchObject({ ok: false, reason: 'not_xlsx' });
    const xsl = zip([
      base[0]!,
      { name: 'xl/workbook.xml', data: Buffer.from('<?xml-stylesheet type="text/xsl" href="http://evil/x.xsl"?><workbook/>') },
    ]);
    expect(guardXlsx('a.xlsx', xsl).ok).toBe(false);
  });

  it('refuses external relationships except ordinary hyperlinks', () => {
    const rels = (type: string, target: string) => ({
      name: 'xl/worksheets/_rels/sheet1.xml.rels',
      data: Buffer.from(`<Relationships><Relationship Id="r1" Type="${type}" Target="${target}" TargetMode="External"/></Relationships>`),
    });
    const fileLink = zip([...base, rels('http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', 'file:///etc/passwd')]);
    expect(guardXlsx('a.xlsx', fileLink)).toMatchObject({ ok: false, reason: 'macros_not_allowed' });
    const webLink = zip([...base, rels('http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', 'https://example.com')]);
    expect(guardXlsx('a.xlsx', webLink)).toEqual({ ok: true });
    const extBook = zip([...base, rels('http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink', 'https://example.com/b.xlsx')]);
    expect(guardXlsx('a.xlsx', extBook).ok).toBe(false);
  });

  it('enforces sheet, row, column, cell-text and file-size limits from the settings', () => {
    const manySheets = zip([
      base[0]!,
      { name: 'xl/workbook.xml', data: Buffer.from(`<workbook><sheets>${'<sheet/>'.repeat(5)}</sheets></workbook>`) },
    ]);
    expect(guardXlsx('a.xlsx', manySheets, { max_sheets: 3 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    const farRow = zip([base[0]!, base[1]!, { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData><row r="9999"/></sheetData></worksheet>') }]);
    expect(guardXlsx('a.xlsx', farRow, { max_rows_per_sheet: 100 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    const farCol = zip([base[0]!, base[1]!, { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData><row r="1"><c r="ZZ1"><v>1</v></c></row></sheetData></worksheet>') }]);
    expect(guardXlsx('a.xlsx', farCol, { max_columns_per_sheet: 26 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    const longCell = zip([base[0]!, base[1]!, { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${'x'.repeat(500)}</t></is></c></row></sheetData></worksheet>`) }]);
    expect(guardXlsx('a.xlsx', longCell, { max_cell_chars: 100 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    expect(guardXlsx('a.xlsx', zip(base), { max_file_bytes: 10 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    expect(guardXlsx('a.xlsx', zip(base), { max_entries: 2 })).toMatchObject({ ok: false, reason: 'not_xlsx' });
  });
});

describe('xlsx guard hardening: encodings, quoting, relationships and local headers (item 5)', () => {
  const sheet = (xml: string) => zip([base[0]!, base[1]!, { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(xml) }]);

  it('refuses a UTF-16 XML part that would hide an XXE declaration from a UTF-8 scan', () => {
    const utf16 = Buffer.from('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE workbook [<!ENTITY x SYSTEM "file:///etc/passwd">]><workbook/>', 'utf16le');
    const pkg = zip([base[0]!, { name: 'xl/workbook.xml', data: Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]) }]);
    expect(guardXlsx('a.xlsx', pkg).ok).toBe(false);
    const declared = zip([base[0]!, { name: 'xl/workbook.xml', data: Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><workbook/>') }]);
    expect(guardXlsx('a.xlsx', declared).ok).toBe(false);
  });

  it('single-quoted attributes and reference-less rows/cells cannot hide from the limits', () => {
    expect(guardXlsx('a.xlsx', sheet("<worksheet><sheetData><row r='9999'/></sheetData></worksheet>"), { max_rows_per_sheet: 100 }).ok).toBe(false);
    expect(guardXlsx('a.xlsx', sheet("<worksheet><sheetData><row r='1'><c r='ZZ1'><v>1</v></c></row></sheetData></worksheet>"), { max_columns_per_sheet: 26 }).ok).toBe(false);
    const noRefs = sheet(`<worksheet><sheetData>${'<row><c><v>1</v></c></row>'.repeat(20)}</sheetData></worksheet>`);
    expect(guardXlsx('a.xlsx', noRefs, { max_cells_total: 10 })).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    expect(guardXlsx('a.xlsx', sheet('<worksheet><dimension ref="A1:ZZ9999"/><sheetData/></worksheet>'), { max_rows_per_sheet: 100 }).ok).toBe(false);
    expect(guardXlsx('a.xlsx', sheet('<worksheet><cols><col min="1" max="999"/></cols><sheetData/></worksheet>'), { max_columns_per_sheet: 26 }).ok).toBe(false);
  });

  it('rich-text runs in one shared string or inline cell count together against the cell limit', () => {
    const shared = zip([...base, { name: 'xl/sharedStrings.xml', data: Buffer.from(`<sst><si><r><t>${'x'.repeat(60)}</t></r><r><t>${'y'.repeat(60)}</t></r></si></sst>`) }]);
    expect(guardXlsx('a.xlsx', shared, { max_cell_chars: 100 }).ok).toBe(false);
    const inline = sheet(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><t>${'x'.repeat(60)}</t></r><r><t>${'y'.repeat(60)}</t></r></is></c></row></sheetData></worksheet>`);
    expect(guardXlsx('a.xlsx', inline, { max_cell_chars: 100 }).ok).toBe(false);
  });

  it('internal relationships must resolve to an existing allowlisted part, with unique ids', () => {
    const rels = (inner: string) => zip([...base, { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(`<Relationships>${inner}</Relationships>`) }]);
    const okRel = rels('<Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>');
    expect(guardXlsx('a.xlsx', okRel)).toEqual({ ok: true });
    const escape = rels('<Relationship Id="r1" Type="x/worksheet" Target="../../etc/passwd"/>');
    expect(guardXlsx('a.xlsx', escape).ok).toBe(false);
    const missing = rels('<Relationship Id="r1" Type="x/worksheet" Target="worksheets/sheet9.xml"/>');
    expect(guardXlsx('a.xlsx', missing).ok).toBe(false);
    const dupId = rels('<Relationship Id="r1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r1" Type="x/worksheet" Target="worksheets/sheet1.xml"/>');
    expect(guardXlsx('a.xlsx', dupId).ok).toBe(false);
    const singleQuotedExternal = zip([...base, {
      name: 'xl/worksheets/_rels/sheet1.xml.rels',
      data: Buffer.from("<Relationships><Relationship Id='r1' Type='x/externalLink' Target='file:///etc/passwd' TargetMode='External'/></Relationships>"),
    }]);
    expect(guardXlsx('a.xlsx', singleQuotedExternal).ok).toBe(false);
  });

  it('the content-type table cannot declare a part outside the allowlist', () => {
    const pkg = zip([
      { name: '[Content_Types].xml', data: Buffer.from('<Types><Override PartName="/xl/embeddings/oleObject1.bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/></Types>') },
      base[1]!, base[2]!,
    ]);
    expect(guardXlsx('a.xlsx', pkg).ok).toBe(false);
    const badDefault = zip([
      { name: '[Content_Types].xml', data: Buffer.from('<Types><Default Extension="bin" ContentType="application/octet-stream"/></Types>') },
      base[1]!, base[2]!,
    ]);
    expect(guardXlsx('a.xlsx', badDefault).ok).toBe(false);
  });

  it('a local header that disagrees with the central directory is refused', () => {
    const pkg = Buffer.from(zip(base));
    // Rename the first part in its local header only: a reader trusting local headers sees another package.
    pkg.write('xl/workbook.xml', 30, 'utf8');
    expect(guardXlsx('a.xlsx', pkg).ok).toBe(false);
  });

  it('the settings file-size limit applies even when the caller passes no explicit limits', () => {
    const varied = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 2654435761) % 251)).toString('base64');
    const big = sheet(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${varied}</t></is></c></row></sheetData></worksheet>`);
    expect(big.length).toBeGreaterThan(1024);
    applyExcelSecuritySettings({ max_file_bytes: 1024 });
    try {
      expect(guardXlsx('a.xlsx', big)).toMatchObject({ ok: false, reason: 'size_or_rows_exceeded' });
    } finally {
      resetExcelSecuritySettings();
    }
  });
});

describe('a real workbook from the internal engine', () => {
  it('passes the allowlist', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.getCell('A1').value = 'Site ID';
    ws.getCell('A2').value = 'XX001';
    const tpl = wb.addWorksheet('_tpl');
    tpl.getCell('A1').value = 'template_id';
    tpl.state = 'veryHidden';
    expect(guardXlsx('t.xlsx', Buffer.from(await wb.xlsx.writeBuffer()))).toEqual({ ok: true });
  });
});

import { configureExcelSigningKeys, configureExcelSigningSecret, signTemplateIdentity, verifyTemplateIdentity, type TemplateIdentity } from '../src/imports/excel-identity';
import { applyExcelSecuritySettings, resetExcelSecuritySettings } from '../src/imports/excel-security';

describe('signed template identity (item 4)', () => {
  const identity: TemplateIdentity = {
    template_id: 'TPL-SITES', version: 3, kind: 'register', project_scope: 'sites', source: 'template_engine',
    header_checksum: 'abc123', field_set_hash: 'def456', sheets: ['Data', 'Instructions', '_lists', '_tpl'],
    parts: [], issued_by: 'E100', issued_at: '2026-12-16T08:00:00.000Z', prefilled: false,
  };
  const kvOf = (id: TemplateIdentity): Map<string, string> => new Map<string, string>([
    ['template_id', id.template_id], ['version', String(id.version)], ['kind', id.kind],
    ['register_key', id.project_scope], ['header_checksum', id.header_checksum],
    ['field_set_hash', id.field_set_hash], ['issued_by', id.issued_by], ['issued_at', id.issued_at],
    ['prefilled', id.prefilled ? 'yes' : 'no'], ...signTemplateIdentity(id),
  ]);

  it('signs and verifies; tampering with version, sheets or checksum breaks it', () => {
    configureExcelSigningSecret('a'.repeat(64));
    try {
      const kv = kvOf(identity);
      expect(verifyTemplateIdentity(kv, identity.sheets).status).toBe('valid');
      const tamperedVersion = new Map(kv); tamperedVersion.set('version', '4');
      expect(verifyTemplateIdentity(tamperedVersion, identity.sheets).status).toBe('invalid');
      expect(verifyTemplateIdentity(kv, [...identity.sheets, 'Extra']).status).toBe('invalid');
      const tamperedSum = new Map(kv); tamperedSum.set('header_checksum', 'zzz');
      expect(verifyTemplateIdentity(tamperedSum, identity.sheets).status).toBe('invalid');
      const forged = new Map(kv); forged.set('identity_signature', 'v1.000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
      expect(verifyTemplateIdentity(forged, identity.sheets).status).toBe('invalid');
      // ARCH46-26: the plain aliases a surface acts on are bound to the signed identity —
      // redirecting register_key to another register or data_sheet to an unsigned sheet
      // refuses the file even though the signature itself still verifies.
      const redirected = new Map(kv); redirected.set('register_key', 'other-register');
      expect(verifyTemplateIdentity(redirected, identity.sheets).status).toBe('invalid');
      const wrongSheet = new Map(kv); wrongSheet.set('data_sheet', 'NotIssued');
      expect(verifyTemplateIdentity(wrongSheet, identity.sheets).status).toBe('invalid');
      const issuedSheet = new Map(kv); issuedSheet.set('data_sheet', 'Data');
      expect(verifyTemplateIdentity(issuedSheet, identity.sheets).status).toBe('valid');
    } finally { configureExcelSigningSecret(undefined); }
  });

  it('ARCH46-26: a signed identity is mandatory by default; unsigned and foreign files refuse', () => {
    expect(EXCEL_SECURITY_DEFAULTS.require_signed_template).toBe(true);
    expect(EXCEL_SECURITY_DEFAULTS.allow_legacy_unsigned).toBe(false);
    expect(normalizeExcelSecurity(null).require_signed_template).toBe(true);
    const kv = new Map<string, string>([['template_id', 'TPL-SITES'], ['version', '3']]);
    expect(verifyTemplateIdentity(kv, ['Data']).status).toBe('missing');
    expect(verifyTemplateIdentity(new Map(), ['Data']).status).toBe('missing');
    // an admin may still relax it explicitly in Settings > Data > Imports > Excel security
    applyExcelSecuritySettings({ require_signed_template: false, allow_legacy_unsigned: true });
    try {
      expect(verifyTemplateIdentity(kv, ['Data']).status).toBe('legacy_unsigned');
    } finally { resetExcelSecuritySettings(); }
    expect(verifyTemplateIdentity(kv, ['Data']).status).toBe('missing');
  });

  it('an old key still verifies after rotation to a dedicated key', () => {
    configureExcelSigningSecret('b'.repeat(64));
    try {
      const kv = kvOf(identity); // signed with the derived key
      configureExcelSigningKeys({ current: 'dedicated-signing-secret-0123456789' });
      expect(verifyTemplateIdentity(kv, identity.sheets).status).toBe('valid');
      const fresh = kvOf(identity); // signed with the dedicated key
      expect(fresh.get('identity_key_id')).not.toBe(kv.get('identity_key_id'));
      expect(verifyTemplateIdentity(fresh, identity.sheets).status).toBe('valid');
    } finally {
      configureExcelSigningSecret(undefined);
      configureExcelSigningKeys(undefined);
    }
  });
});

import { ExcelWorkerError, extractWorkbookInWorker, probeWorkbookInWorker } from '../src/imports/excel-worker';

describe('isolated worker probe (item 6)', () => {
  it('parses a real workbook in the worker and returns its sheet inventory', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').getCell('B2').value = 'x';
    wb.addWorksheet('_tpl').getCell('A1').value = 'template_id';
    const probe = await probeWorkbookInWorker(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(probe.sheets.map((s) => s.name)).toEqual(['Data', '_tpl']);
    expect(probe.duration_ms).toBeGreaterThanOrEqual(0);
  }, 30000);

  it('a garbage buffer fails in the worker, not in this process', async () => {
    await expect(probeWorkbookInWorker(Buffer.from('not a workbook'))).rejects.toBeInstanceOf(ExcelWorkerError);
  }, 30000);

  it('the timeout terminates the worker and refuses the file', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 2000; r++) ws.getCell(r, 1).value = `row-${r}`;
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, worker_timeout_ms: 1 }))
      .rejects.toMatchObject({ code: 'timeout' });
  }, 30000);

  it('sheet inventory beyond the settings limits is refused', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('A'); wb.addWorksheet('B'); wb.addWorksheet('C');
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, max_sheets: 2 }))
      .rejects.toMatchObject({ code: 'limits' });
  }, 30000);
  const bigBuffer = async (): Promise<Buffer> => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 2000; r++) ws.getCell(r, 1).value = `row-${r}`;
    return Buffer.from(await wb.xlsx.writeBuffer());
  };

  it('the processor-time limit kills the reader process and this process stays healthy', async () => {
    const buf = await bigBuffer();
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, worker_cpu_ms: 1 }))
      .rejects.toMatchObject({ code: 'cpu' });
    const after = await probeWorkbookInWorker(buf);
    expect(after.sheets[0]?.row_count).toBe(2000);
    expect(after.cpu_ms).toBeGreaterThan(0);
    expect(after.peak_rss_mb).toBeGreaterThan(0);
    expect(after.cells_total).toBe(2000);
  }, 30000);

  it('the resident-memory limit kills the reader process and this process stays healthy', async () => {
    const buf = await bigBuffer();
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, worker_rss_mb: 16 }))
      .rejects.toMatchObject({ code: 'memory' });
    await expect(probeWorkbookInWorker(buf)).resolves.toMatchObject({ cells_total: 2000 });
  }, 30000);

  it('the heap cap kills an exhausting workbook in the reader alone', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 20000; r++) ws.getCell(r, 1).value = `${'x'.repeat(200)}${r}`;
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, worker_memory_mb: 16, worker_timeout_ms: 60000, worker_cpu_ms: 60000 }))
      .rejects.toMatchObject({ code: 'memory' });
  }, 60000);

  it('cell-count and cell-length limits are enforced inside the reader', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.getCell('A1').value = 'abcd'; ws.getCell('A2').value = 'x'; ws.getCell('A3').value = 'y';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, max_cells_total: 2 }))
      .rejects.toMatchObject({ code: 'limits' });
    await expect(probeWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, max_cell_chars: 3 }))
      .rejects.toMatchObject({ code: 'limits' });
  }, 30000);

  it('the bounded queue refuses past the wait limit and recovers afterwards', async () => {
    const buf = await bigBuffer();
    const cfg = { ...EXCEL_SECURITY_DEFAULTS, worker_max_concurrent: 1, worker_queue_timeout_ms: 1 };
    const results = await Promise.allSettled([probeWorkbookInWorker(buf, cfg), probeWorkbookInWorker(buf, cfg)]);
    const codes = results.map((r) => (r.status === 'rejected' ? (r.reason as ExcelWorkerError).code : 'ok')).sort();
    expect(codes).toEqual(['ok', 'queue']);
    // The timed-out waiter left no stale slot behind: the next reader is admitted at once.
    await expect(probeWorkbookInWorker(buf, cfg)).resolves.toMatchObject({ cells_total: 2000 });
  }, 30000);

  it('extracts the full workbook in the reader: values, dates, formulas, rich text and links survive', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.getCell('A1').value = 'المنطقة';
    ws.getCell('B1').value = 42;
    ws.getCell('C1').value = new Date(Date.UTC(2026, 0, 2));
    ws.getCell('D1').value = { formula: 'B1*2', result: 84 };
    ws.getCell('E1').value = { text: 'site', hyperlink: 'https://example.invalid/site' };
    ws.getCell('F1').value = { richText: [{ text: 'a' }, { text: 'b' }] };
    ws.getCell('G1').value = true;
    const tpl = wb.addWorksheet('_tpl');
    tpl.state = 'veryHidden';
    tpl.getCell('A1').value = 'template_id';
    tpl.getCell('B1').value = 'TPL-X';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const extracted = await extractWorkbookInWorker(buf);
    expect(extracted.read.sheetNames).toEqual(['Data', '_tpl']);
    const data = extracted.read.sheets.find((x) => x.name === 'Data');
    const row = data?.rows.get(1);
    expect(row?.get('A')?.value).toBe('المنطقة');
    expect(row?.get('B')?.value).toBe(42);
    expect(row?.get('C')?.value).toBeInstanceOf(Date);
    expect((row?.get('C')?.value as Date).toISOString().slice(0, 10)).toBe('2026-01-02');
    expect(row?.get('D')).toMatchObject({ formula: true, value: 84 });
    expect(row?.get('E')).toMatchObject({ value: 'site', hyperlink: 'https://example.invalid/site' });
    expect(row?.get('F')?.value).toBe('ab');
    expect(row?.get('G')?.value).toBe(true);
    expect(extracted.read.sheets.find((x) => x.name === '_tpl')?.state).toBe('veryHidden');
    expect(extracted.formula_cells).toBe(1);
  }, 30000);

  it('extraction limits refuse in the reader: cells, output size and a macro name', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 50; r++) ws.getCell(r, 1).value = 'x'.repeat(100);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(extractWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, max_cells_total: 10 }))
      .rejects.toMatchObject({ code: 'limits' });
    // A tiny uncompressed budget caps the extracted reply itself, not only the input.
    await expect(extractWorkbookInWorker(buf, { ...EXCEL_SECURITY_DEFAULTS, max_uncompressed_bytes: 1024, max_file_bytes: 1024 }))
      .rejects.toMatchObject({ code: 'limits' });
    await expect(extractWorkbookInWorker(buf, EXCEL_SECURITY_DEFAULTS, { fileName: 'plan.xlsm' }))
      .rejects.toMatchObject({ code: 'parse', reason: 'macros_not_allowed' });
  }, 30000);

  it('isolation is a floor: extraction still runs in the reader when the settings switch is off', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').getCell('A1').value = 'x';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const cfg = { ...EXCEL_SECURITY_DEFAULTS, enabled: false, worker_enabled: false, worker_timeout_ms: 1 };
    // The reader's own timeout still governs, proving the parse did not move into this process.
    await expect(extractWorkbookInWorker(buf, cfg)).rejects.toMatchObject({ code: 'timeout' });
  }, 30000);
});

import { checkExcelDownloadRateLimit, checkExcelRateLimit, configureExcelRateLimitDoor, enforceExcelDownloadRateLimit, gateExcelUploadOrReject, resetExcelRateLimit, runExcelUploadGate } from '../src/imports/excel-upload-gate';
import { ProblemException } from '../src/common/problem';
import { ScannerUnavailable, type Scanner } from '../src/documents/clamav';

describe('virus scan and rate limit gate (item 7)', () => {
  const doorHits = new Map<string, number>();
  configureExcelRateLimitDoor(async (key, limit) => {
    const n = (doorHits.get(key) ?? 0) + 1;
    doorHits.set(key, n);
    return n > limit ? 30 : 0;
  });
  const clean: Scanner = { scan: async () => ({ infected: false }), ping: async () => true };
  const infected: Scanner = { scan: async () => ({ infected: true, signature: 'Eicar-Test' }), ping: async () => true };
  const down: Scanner = { scan: async () => { throw new ScannerUnavailable('clamd unreachable'); }, ping: async () => false };

  it('a clean file passes, an infected file is refused as malware', async () => {
    resetExcelRateLimit(); doorHits.clear();
    await expect(runExcelUploadGate({ userId: 'u1', source: 'test', buffer: Buffer.from('x') }, EXCEL_SECURITY_DEFAULTS, clean))
      .resolves.toMatchObject({ scan_status: 'clean' });
    await expect(runExcelUploadGate({ userId: 'u1', source: 'test', buffer: Buffer.from('x') }, EXCEL_SECURITY_DEFAULTS, infected))
      .rejects.toMatchObject({ code: 'malware' });
  });

  it('scanner down: fail_closed refuses, fail_open flags pending_rescan', async () => {
    resetExcelRateLimit(); doorHits.clear();
    await expect(runExcelUploadGate({ userId: 'u2', source: 'test', buffer: Buffer.from('x') }, EXCEL_SECURITY_DEFAULTS, down))
      .rejects.toMatchObject({ code: 'malware_scan_unavailable' });
    await expect(runExcelUploadGate({ userId: 'u2', source: 'test', buffer: Buffer.from('x') },
      { ...EXCEL_SECURITY_DEFAULTS, scan_failure: 'fail_open' }, down))
      .resolves.toMatchObject({ scan_status: 'pending_rescan' });
    await expect(runExcelUploadGate({ userId: 'u2', source: 'test', buffer: Buffer.from('x') },
      { ...EXCEL_SECURITY_DEFAULTS, virus_scan_required: false }, infected))
      .resolves.toMatchObject({ scan_status: 'not_required' });
  });

  it('the per-person rate limit refuses past the settings limit with a retry time', async () => {
    resetExcelRateLimit(); doorHits.clear();
    const cfg = { ...EXCEL_SECURITY_DEFAULTS, rate_limit_per_minute: 2 };
    await expect(checkExcelRateLimit('u3', 'test', cfg)).resolves.toBeNull();
    await expect(checkExcelRateLimit('u3', 'test', cfg)).resolves.toBeNull();
    await expect(checkExcelRateLimit('u3', 'test', cfg)).rejects.toThrowError(/at most 2 per minute/);
    await expect(checkExcelRateLimit('other', 'test', cfg)).resolves.toBeNull();
    
    await expect(checkExcelRateLimit('u3', 'test', { ...cfg, rate_limit_per_minute: 0 })).resolves.toBeNull();
  });

  it('the download rate limit is an Excel setting, counted apart from uploads (EXCEL-07)', async () => {
    resetExcelRateLimit(); doorHits.clear();
    // Default and bounds live in the Excel settings, like the upload limit.
    expect(EXCEL_SECURITY_DEFAULTS.download_rate_limit_per_minute).toBe(10);
    expect(normalizeExcelSecurity({ download_rate_limit_per_minute: 99999 }).download_rate_limit_per_minute).toBe(600);
    expect(normalizeExcelSecurity({ download_rate_limit_per_minute: -1 }).download_rate_limit_per_minute).toBe(0);
    const cfg = { ...EXCEL_SECURITY_DEFAULTS, rate_limit_per_minute: 1, download_rate_limit_per_minute: 2 };
    await expect(checkExcelDownloadRateLimit('u4', 'template-download', cfg)).resolves.toBeNull();
    await expect(checkExcelDownloadRateLimit('u4', 'template-download', cfg)).resolves.toBeNull();
    await expect(checkExcelDownloadRateLimit('u4', 'template-download', cfg)).rejects.toThrowError(/Excel downloads: at most 2 per minute/);
    // Downloads never eat the upload allowance, and another person is unaffected.
    await expect(checkExcelRateLimit('u4', 'test', cfg)).resolves.toBeNull();
    await expect(checkExcelDownloadRateLimit('other', 'template-download', cfg)).resolves.toBeNull();
    // 0 = no limit; disabled settings = no limit; the window slides.
    await expect(checkExcelDownloadRateLimit('u4', 'template-download', { ...cfg, download_rate_limit_per_minute: 0 })).resolves.toBeNull();
    await expect(checkExcelDownloadRateLimit('u4', 'template-download', { ...cfg, enabled: false })).resolves.toBeNull();
    
    // The download door answers 429 rate_limited with Retry-After past the limit.
    resetExcelRateLimit(); doorHits.clear();
    const one = { ...EXCEL_SECURITY_DEFAULTS, download_rate_limit_per_minute: 1 };
    await expect(enforceExcelDownloadRateLimit('u5', 'template-download', one)).resolves.toBeNull();
    let err: unknown;
    try { await enforceExcelDownloadRateLimit('u5', 'template-download', one); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ProblemException);
    expect((err as ProblemException).code).toBe('rate_limited');
    expect((err as ProblemException).opts.headers?.['Retry-After']).toBeTruthy();
  });

  it('the shared refusal door audits first, then answers 422/503/429 with the true code', async () => {
    resetExcelRateLimit(); doorHits.clear();
    const audited: { code: string; ctx?: Record<string, unknown> }[] = [];
    const reject = async (code: string, detail: string, ctx?: Record<string, unknown>): Promise<never> => {
      audited.push({ code, ctx });
      throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
    };
    // malware: 422 file_rejected, signature only in the audit context
    await expect(gateExcelUploadOrReject(Buffer.from('x'), { userId: 'u9', source: 'test' }, reject, undefined,
      { settings: EXCEL_SECURITY_DEFAULTS, scanner: infected }))
      .rejects.toMatchObject({ code: 'file_rejected', opts: { extra: { reason: 'malware' } } });
    expect(audited[0]).toMatchObject({ code: 'malware', ctx: { signature: 'Eicar-Test', scan_status: 'malware' } });
    // scanner down + fail_closed: 503
    await expect(gateExcelUploadOrReject(Buffer.from('x'), { userId: 'u9', source: 'test' }, reject, undefined,
      { settings: EXCEL_SECURITY_DEFAULTS, scanner: down }))
      .rejects.toMatchObject({ code: 'malware_scan_unavailable' });
    // rate limit: 429 with Retry-After, and the refused attempt is audited
    const cfg = { ...EXCEL_SECURITY_DEFAULTS, rate_limit_per_minute: 1 };
    await gateExcelUploadOrReject(Buffer.from('x'), { userId: 'u10', source: 'test' }, reject, undefined,
      { settings: cfg, scanner: clean });
    const err = await gateExcelUploadOrReject(Buffer.from('x'), { userId: 'u10', source: 'test' }, reject, undefined,
      { settings: cfg, scanner: clean }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemException);
    expect((err as ProblemException).code).toBe('rate_limited');
    expect((err as ProblemException).opts.headers?.['Retry-After']).toBeTruthy();
    expect(audited.at(-1)?.code).toBe('rate_limited');
    // skipRateLimit (Master import counts in the database limiter): no second counter
    await expect(gateExcelUploadOrReject(Buffer.from('x'), { userId: 'u10', source: 'test', skipRateLimit: true },
      reject, undefined, { settings: cfg, scanner: clean })).resolves.toMatchObject({ scan_status: 'clean' });
  });
});

import { createServer } from 'node:net';
import { extractGuardedWorkbook, openWorkbook } from '../src/imports/import-runner';
import { configureScanConfig } from '../src/common/scan-config';

describe('scan before parse on the import surface (file protection item 3)', () => {
  it('an infected upload is refused as malware before the guard or parser; a clean one reaches them', async () => {
    // A real clamd-shaped stub over TCP: INSTREAM in, FOUND when the marker is in the bytes.
    const server = createServer((sock) => {
      const parts: Buffer[] = [];
      sock.on('data', (d: Buffer) => {
        parts.push(d);
        const all = Buffer.concat(parts);
        if (all.length >= 4 && all.subarray(all.length - 4).equals(Buffer.alloc(4))) {
          sock.end(all.includes('EICAR-MARKER') ? 'stream: Eicar-Test FOUND\0' : 'stream: OK\0');
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    configureScanConfig({ mode: 'clamd', host: '127.0.0.1', port, timeoutMs: 5000, onFailure: 'fail_closed' });
    applyExcelSecuritySettings({ ...EXCEL_SECURITY_DEFAULTS, rate_limit_per_minute: 0 });
    const audited: string[] = [];
    const reject = async (code: string, detail: string): Promise<never> => {
      audited.push(code);
      throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
    };
    try {
      // Garbage bytes: the guard/parser would say not_xlsx, so a malware answer proves the scan ran first.
      const infected = Buffer.from('not a workbook EICAR-MARKER');
      await expect(openWorkbook({ originalname: 'x.xlsx', buffer: infected }, reject,
        { guardFallback: 'no', gate: { userId: 'u-scan', source: 'test-surface' } }))
        .rejects.toMatchObject({ code: 'file_rejected', opts: { extra: { reason: 'malware' } } });
      await expect(extractGuardedWorkbook({ originalname: 'x.xlsx', buffer: infected }, reject,
        { guardFallback: 'no', gate: { userId: 'u-scan', source: 'test-surface' } }))
        .rejects.toMatchObject({ code: 'file_rejected', opts: { extra: { reason: 'malware' } } });
      expect(audited).toEqual(['malware', 'malware']);
      // The same garbage without the marker passes the scan and is refused by the guard instead.
      await expect(openWorkbook({ originalname: 'x.xlsx', buffer: Buffer.from('not a workbook') }, reject,
        { guardFallback: 'no', gate: { userId: 'u-scan', source: 'test-surface' } }))
        .rejects.toMatchObject({ code: 'template_rejected' });
      expect(audited.at(-1)).not.toBe('malware');
    } finally {
      resetExcelSecuritySettings();
      configureScanConfig({ mode: 'off', host: '127.0.0.1', port: 3310, timeoutMs: 5000, onFailure: 'fail_closed' });
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('migration 10910 fresh-database order (audit gap EXCEL-ROOT-08)', () => {
  it('creates every function before the owner/grant block alters it, in both mirrors', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const mirrors = [
      join(__dirname, '..', 'prisma', 'migrations', '10910_excel_security_settings', 'migration.sql'),
      join(__dirname, '..', '..', '..', 'db', 'sql', '10910_excel_security_settings.sql'),
    ];
    const texts = mirrors.map((p) => readFileSync(p, 'utf8'));
    expect(texts[0]).toBe(texts[1]);
    for (const sql of texts) {
      const ownerBlock = sql.indexOf("ALTER FUNCTION ' || f || ' OWNER TO pmis_definer");
      expect(ownerBlock).toBeGreaterThan(-1);
      for (const fn of ['excel_security_cfg', 'excel_security_json', 'admin_set_excel_security', 'excel_retention_purge']) {
        const create = sql.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`);
        expect(create, fn).toBeGreaterThan(-1);
        expect(create, fn).toBeLessThan(ownerBlock);
      }
    }
  });
});
