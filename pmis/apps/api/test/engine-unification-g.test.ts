import { describe, expect, it, vi } from 'vitest';
import { extractGuardedWorkbook, inboxToStagedRows, parsePastedRows, runStagedImport, stagedCounts, IMPORT_PROFILES, ImportProfileRegistry, type StagingImportProfile } from '../src/imports/import-runner';
import { doorKindOf, EXPORT_KINDS, ExportKindRegistry, exportCsvCell } from '../src/exports/kinds';
import { columnToFieldDef, placeholderErrors, placeholdersIn, renderTemplate, sanitizeHtml, validateAnswers, TEMPLATE_KINDS } from '../src/template-engine/template-engine';
import { checkAnswers, type FieldForm } from '../src/field-forms/field-forms.service';

/** Engine unification G (10900): the pure cores of the import runner, the export kind registry and the template/form engine. */

describe('import runner staging, paste and inbox alignment', () => {
  it('runs preview without apply, then apply, with shared counts', async () => {
    const apply = vi.fn(async () => ({ applied: 2, failed: 1 }));
    const profile: StagingImportProfile<{ code: string }, { id: string }> = {
      descriptor: IMPORT_PROFILES.find((p) => p.key === 'client_setup_migration')!,
      preview: async (rows) => ({
        run: { id: 'run-1' },
        staged: rows.map((row, i) => ({ row_no: i + 1, action: i === 2 ? 'error' as const : 'create' as const, row, errors: i === 2 ? [{ path: '/code', code: 'invalid', message: 'bad' }] : [] })),
      }),
      apply,
      report: async () => ({ name: 'report.csv', body: 'code\nA\n' }),
    };
    const preview = await runStagedImport(profile, [{ code: 'A' }, { code: 'B' }, { code: '' }], { apply: false });
    expect(preview.counts).toEqual({ rows: 3, create: 2, update: 0, skip: 0, unchanged: 0, error: 1 });
    expect(apply).not.toHaveBeenCalled();
    const done = await runStagedImport(profile, [{ code: 'A' }, { code: 'B' }, { code: '' }], { apply: true });
    expect(done.applied).toEqual({ applied: 2, failed: 1 });
    expect(stagedCounts(done.staged).rows).toBe(3);
  });

  it('parses pasted TSV with header matching, quoted cells and unknown columns reported', () => {
    const r = parsePastedRows('code\tname\tmystery\nS1\t"North\tgate"\tx\nS2\tSouth\ty', ['code', 'name']);
    expect(r.rows).toEqual([{ code: 'S1', name: 'North\tgate' }, { code: 'S2', name: 'South' }]);
    expect(r.unknown_columns).toEqual(['mystery']);
    expect(parsePastedRows('  ', ['code']).errors[0]?.code).toBe('empty');
    expect(parsePastedRows('code\nA\nB', ['code'], { maxRows: 1 }).errors[0]?.code).toBe('size_or_rows_exceeded');
  });

  it('normalises an inbox message to a staged row and refuses a missing identity', () => {
    const ok = inboxToStagedRows({ source: 'email_in', external_id: 'm1', received_at: '2026-12-12T00:00:00Z', fields: { subject: 'Hi' } });
    expect(ok[0]).toMatchObject({ action: 'create', row: { subject: 'Hi', _source: 'email_in', _external_id: 'm1' } });
    const bad = inboxToStagedRows({ source: 'intake', external_id: ' ', received_at: 'not-a-date', fields: {} });
    expect(bad[0]?.action).toBe('error');
    expect(bad[0]?.errors).toHaveLength(2);
  });

  it('registry lists migrated, carrier and remaining profiles exactly once', () => {
    const keys = IMPORT_PROFILES.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(IMPORT_PROFILES.filter((p) => p.status === 'migrated').map((p) => p.key)).toContain('holidays');
    expect(IMPORT_PROFILES.find((p) => p.key === 'client_setup_migration')?.status).toBe('carrier');
  });
});

describe('export kind registry', () => {
  it('maps job scopes to door kinds, PMO included', () => {
    expect(doorKindOf({ kind: 'master_export' })).toBe('master');
    expect(doorKindOf({ kind: 'master_export', export_kind: 'site_pack' })).toBe('site_pack');
    expect(doorKindOf({ kind: 'pmo_export', pmo_kind: 'bulk' })).toBe('pmo_bulk');
    expect(doorKindOf({ kind: 'pmo_export', export_kind: 'bulk' })).toBe('pmo_bulk');
    expect(doorKindOf({ kind: 'pmo_export' })).toBe('pmo_site_package');
    expect(doorKindOf(null)).toBe('unknown');
  });

  it('a carrier registers its kind and handler; job kinds follow migrated kinds only', () => {
    const registry = new ExportKindRegistry();
    expect(registry.jobKinds()).not.toContain('pmo_export');
    const pmo = EXPORT_KINDS.find((k) => k.key === 'pmo_site_package')!;
    registry.register(pmo, { start: async () => ({ id: 'job' }), download: async () => ({ file: 'f', headers: {} }) });
    expect(registry.kinds().find((k) => k.key === 'pmo_site_package')?.status).toBe('migrated');
    expect(registry.jobKinds()).toContain('pmo_export');
    expect(registry.handler('pmo_site_package')).toBeTruthy();
  });
});

describe('template/form engine', () => {
  it('renders placeholders with filters and defaults, escaping in html mode', () => {
    expect(renderTemplate('Site {{site.code}} {{missing|default:n/a}} {{name|upper}}', { site: { code: 'S1' }, name: 'north' }))
      .toBe('Site S1 n/a NORTH');
    expect(renderTemplate('<p>{{name}}</p>', { name: '<script>x</script>' }, { mode: 'html' })).toBe('<p>&lt;script&gt;x&lt;/script&gt;</p>');
    expect(placeholdersIn('{{a.b|date}}')[0]).toMatchObject({ path: 'a.b', filter: 'date' });
    expect(placeholderErrors('mail', 'Hi {{recipient_name}} {{secret}}')).toHaveLength(1);
    expect(placeholderErrors('library', '{{anything}}')).toEqual([]);
  });

  it('scans hostile placeholder text in linear time and keeps it literal (CodeQL js/redos)', () => {
    const hostile = '{{{{A|_:' + '{{{{A|_:|'.repeat(4000);
    const started = Date.now();
    expect(placeholdersIn(hostile)).toEqual([]);
    expect(renderTemplate(hostile, { A: 'x' })).toBe(hostile);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(renderTemplate('{{ name | default:Dr. No }} {{name}}', {})).toBe('Dr. No ');
  });

  it('sanitizes template HTML by allowlist', () => {
    const dirty = '<p onclick="x()">Hi<script>alert(1)</script><a href="javascript:evil()">link</a><a href="https://example.com">ok</a><iframe src="https://x"></iframe></p>';
    const clean = sanitizeHtml(dirty);
    expect(clean).not.toContain('script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('href="https://example.com"');
  });

  it('validates answers through the one field model, field-forms wording kept', () => {
    const form: FieldForm = {
      code: 'visit', name_en: 'Visit', name_ar: '', enabled: true, signature: false,
      fields: [
        { key: 'note', label_en: 'Note', label_ar: '', type: 'text', required: true, options: [] },
        { key: 'ok', label_en: 'OK', label_ar: '', type: 'yesno', required: false, options: [] },
        { key: 'grade', label_en: 'Grade', label_ar: '', type: 'choice', required: false, options: ['A', 'B'] },
      ],
    };
    expect(checkAnswers(form, { note: 'done', ok: true, grade: 'A' })).toEqual([]);
    const errs = checkAnswers(form, { ok: 'yes', grade: 'C', extra: 1 });
    expect(errs.map((e) => e.code)).toEqual(['unknown_field', 'required', 'invalid', 'invalid']);
    expect(validateAnswers([columnToFieldDef({ code: 'when', data_type: 'date', is_required: true })], { when: '2026-12-12' })).toEqual([]);
    expect(columnToFieldDef({ code: 'x', type: 'boolean', is_hidden: true })).toMatchObject({ type: 'yesno', hidden: true });
  });

  it('registry covers library, field forms, intake, record templates, custom fields, registers and mail', () => {
    expect(TEMPLATE_KINDS.map((k) => k.key)).toEqual(['library', 'field_form', 'intake', 'record_template', 'custom_field', 'register', 'mail']);
  });
});

describe('remaining consumers migrated in the open carrier', () => {
  it('every import profile and template kind is migrated except the Report Center export kind', () => {
    expect(IMPORT_PROFILES.filter((p) => p.status === 'remaining')).toEqual([]);
    expect(TEMPLATE_KINDS.filter((k) => k.status === 'remaining')).toEqual([]);
    expect(EXPORT_KINDS.filter((k) => k.status === 'remaining').map((k) => k.key)).toEqual(['report']);
  });

  it('extractGuardedWorkbook refuses a non-xlsx file through the caller door', async () => {
    const reject = vi.fn(async (code: string, detail: string) => { throw new Error(`${code}:${detail}`); });
    await expect(extractGuardedWorkbook(
      { originalname: 'x.xlsx', buffer: Buffer.from('not a zip') },
      reject as never,
      { guardFallback: 'The file is not accepted.', gate: { userId: 'u-gate-test', source: 'test', skipRateLimit: true } },
    )).rejects.toThrow(/not_xlsx|macros_not_allowed/);
    expect(reject).toHaveBeenCalledOnce();
  });

  it('a carrier import profile registers and reads migrated; the CSV cell guards formulas', () => {
    const registry = new ImportProfileRegistry();
    expect(registry.profiles().find((p) => p.key === 'client_setup_migration')?.status).toBe('carrier');
    registry.register(IMPORT_PROFILES.find((p) => p.key === 'client_setup_migration')!);
    expect(registry.profiles().find((p) => p.key === 'client_setup_migration')?.status).toBe('migrated');
    expect(exportCsvCell('=2+2')).toBe("'=2+2");
    expect(exportCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(exportCsvCell('a,b')).toBe('"a,b"');
    expect(exportCsvCell(null)).toBe('');
  });

  it('the sanitizer cannot be reassembled by nesting and refuses svg data URIs', () => {
    expect(sanitizeHtml('<scr<script>ipt>alert(1)</script>')).not.toContain('<script');
    expect(sanitizeHtml('<img src="data:image/svg+xml;base64,PHN2Zz4=">')).not.toContain('data:image');
    expect(sanitizeHtml('<img src="data:image/png;base64,iVBORw0KGgo=">')).toContain('data:image/png');
  });

  it('mail placeholders render through the engine and unknown ones stay', () => {
    expect(renderTemplate('Open {{app_url}} {{later}}', { app_url: 'https://x' }, { missing: 'keep' })).toBe('Open https://x {{later}}');
  });
});
