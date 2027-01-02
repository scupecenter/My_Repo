import { describe, expect, it, vi } from 'vitest';
import { DocumentEngineService } from '../src/document-lifecycle/document-engine.service';
import { writeExcelWorkbook } from '../src/excel/excel-engine';

/**
 * GAP-4682-UNCOVERED (document wizard successful workbook open): a real
 * .xlsx built by the system writer goes through the whole wizard door —
 * settings switch, templates/import grant, virus-scan/rate gate, isolated
 * reader with its package guard, header scan, alias mapping, cleanup
 * analysis and the cleaned-file build. Only the database door and the
 * template catalogue/build doors are fakes; the workbook is never mocked.
 */
let userSeq = 0;
const auth = () => {
  userSeq += 1;
  return {
    user: { id: `00000000-0000-4000-8000-${String(userSeq).padStart(12, '0')}`, email: 'admin@example.test' },
    state: { isAdmin: true, guest: false, externalGuest: false },
  } as never;
};

const COLUMNS = [
  { code: 'site_code', header: 'Site', type: 'text', kind: 'site' },
  { code: 'title', header: 'Title', type: 'text', kind: 'field' },
  { code: 'state', header: 'State', type: 'list', kind: 'field', options: ['open', 'closed'] },
  { code: 'due', header: 'Due', type: 'date', kind: 'field' },
];

function setup() {
  const audit: string[] = [];
  const sqlText = (sql: unknown): string => {
    const s = sql as { strings?: string[]; text?: string };
    return s.strings ? s.strings.join('?') : String(s.text ?? sql);
  };
  const door = {
    json: async (sql: unknown) => {
      if (sqlText(sql).includes('document_engine_settings_json')) return { version: 3, can_edit: true };
      return { ok: true };
    },
    rows: async (sql: unknown) => {
      const t = sqlText(sql);
      if (t.includes('register_fields')) return [{ code: 'title', import_aliases: ['العنوان'] }];
      if (t.includes('FROM users')) return [{ employee_id: 'E-9' }];
      if (t.includes('log_audit_write')) { audit.push(t); return [{ ok: true }]; }
      return [{ j: { ok: true } }];
    },
  };
  const templates = {
    current: vi.fn(async () => ({
      template_id: 'issues', is_active: true, kind: 'register', register_key: 'issues', columns: COLUMNS,
    })),
    build: vi.fn(async (_t: unknown, _c: unknown, _rows: unknown, _o: unknown) => Buffer.from('cleaned-xlsx')),
  };
  const access = { hasGrant: async () => true, requireAdmin: async () => undefined };
  const svc = new DocumentEngineService(
    door as never, access as never, templates as never,
    {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    { jobsEnabled: false } as never);
  return { svc, templates, audit };
}

function book(rows: unknown[][], extraSheets: { name: string; state?: 'hidden' | 'veryHidden'; rows: unknown[][] }[] = []) {
  const buffer = writeExcelWorkbook({
    sheets: [
      ...extraSheets.map((s) => ({ name: s.name, state: s.state, rows: s.rows as never })),
      { name: 'Data', rows: rows as never },
    ],
  });
  return { buffer, originalname: 'filled.xlsx', size: buffer.length } as never;
}

describe('document wizard successful workbook open (GAP-4682-UNCOVERED)', () => {
  it('analyse opens a real workbook behind the scan gate and maps/cleans it', async () => {
    const { svc, audit } = setup();
    const file = book([
      ['Site', 'العنوان', 'State', 'Due', 'Notes'],
      ['TRP-01', '  Broken   antenna  ', 'Open', '02/01/2027', 'ignored'],
      ['TRP-02', 'Radio check', 'opn', '2027-01-03', 'also ignored'],
      ['', '', '', '', ''],
    ]);
    const out = await svc.wizardAnalyse(auth(), 'issues', file, { mode: 'analyse' }, undefined);
    expect(out.template_id).toBe('issues');
    expect(out.sheet).toBe('Data');
    expect(out.header_row).toBe(1);
    expect(out.rows).toBe(2);
    expect(out.source_headers).toEqual(['Site', 'العنوان', 'State', 'Due', 'Notes']);
    const byCode = new Map(out.mapping.map((m) => [m.code, m]));
    expect(byCode.get('site_code')).toMatchObject({ source: 0, how: 'exact' });
    expect(byCode.get('title')).toMatchObject({ source: 1, how: 'alias' });
    expect(byCode.get('state')).toMatchObject({ source: 2, how: 'exact' });
    expect(byCode.get('due')).toMatchObject({ source: 3, how: 'exact' });
    expect(out.unmapped_source).toEqual([{ index: 4, header: 'Notes' }]);
    const fixKinds = new Map(out.fixes.map((f) => [f.kind, f.count]));
    expect(fixKinds.get('whitespace')).toBeGreaterThanOrEqual(1);
    expect(fixKinds.get('list')).toBe(1);
    expect(out.unmatched_values).toHaveLength(1);
    expect(out.unmatched_values[0]).toMatchObject({ column: 'state', value: 'opn', count: 1 });
    expect(out.unmatched_values[0]!.suggestions.map((s) => s.option)).toContain('open');
    expect(audit.some((t) => t.includes('import_wizard.analyse'))).toBe(true);
  });

  it('skips hidden/underscore sheets and finds the header below a banner row', async () => {
    const { svc } = setup();
    const file = book(
      [
        ['Quarterly site issues export'],
        ['Site', 'Title', 'State', 'Due'],
        ['BNG-01', 'Tower paint', 'closed', '2027-02-01'],
      ],
      [
        { name: '_meta', rows: [['Site', 'Title'], ['X', 'Y']] },
        { name: 'Hidden', state: 'hidden', rows: [['Site', 'Title'], ['X', 'Y']] },
      ]);
    const out = await svc.wizardAnalyse(auth(), 'issues', file, { mode: 'analyse' }, undefined);
    expect(out.sheet).toBe('Data');
    expect(out.header_row).toBe(2);
    expect(out.rows).toBe(1);
    expect(out.mapping.find((m) => m.code === 'title')).toMatchObject({ source: 1, how: 'exact' });
  });

  it('file mode applies the edited mapping + selected fix kinds and builds the cleaned workbook', async () => {
    const { svc, templates, audit } = setup();
    const file = book([
      ['Site', 'Title', 'State', 'Due'],
      ['TRP-01', '  Broken   antenna  ', 'Open', '2027-01-02'],
    ]);
    const out = await svc.wizardFile(auth(), 'issues', file, {
      mode: 'file', fix_kinds: 'whitespace', mapping: JSON.stringify({ due: null }),
    }, undefined);
    expect(out.buffer.toString()).toBe('cleaned-xlsx');
    expect(out.fileName).toMatch(/^issues_cleaned_\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(templates.build).toHaveBeenCalledTimes(1);
    const rows = templates.build.mock.calls[0]![2] as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ site_code: 'TRP-01', title: 'Broken antenna' });
    // fix_kinds narrowed to whitespace only: the list value is not folded.
    expect(rows[0]!.state).toBe('Open');
    // Edited mapping unmapped the due column.
    expect(rows[0]).not.toHaveProperty('due');
    expect(templates.build.mock.calls[0]![3]).toMatchObject({ prefill: false, employeeId: 'E-9' });
    expect(audit.some((t) => t.includes('import_wizard.file'))).toBe(true);
  });

  it('refuses an unreadable file, a headerless sheet, bad mapping JSON and unknown fix kinds', async () => {
    const { svc } = setup();
    const junk = { buffer: Buffer.from('not a workbook at all'), originalname: 'x.xlsx', size: 21 } as never;
    await expect(svc.wizardAnalyse(auth(), 'issues', junk, { mode: 'analyse' }, undefined)).rejects.toThrow();
    const headerless = book([['only one cell'], ['another']]);
    await expect(svc.wizardAnalyse(auth(), 'issues', headerless, { mode: 'analyse' }, undefined)).rejects.toThrow();
    const good = book([['Site', 'Title'], ['TRP-01', 'Antenna']]);
    await expect(svc.wizardAnalyse(auth(), 'issues', good, { mode: 'analyse', mapping: '{bad' }, undefined))
      .rejects.toThrow();
    await expect(svc.wizardAnalyse(auth(), 'issues', good, { mode: 'analyse', mapping: '{"title":99}' }, undefined))
      .rejects.toThrow();
    await expect(svc.wizardFile(auth(), 'issues', good, { mode: 'file', fix_kinds: 'whitespace,bogus' }, undefined))
      .rejects.toThrow();
  });
});
