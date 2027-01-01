import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { cleanCell, closest, mapColumns, type ColumnMatch, type CleanOpts, type Fix, type FixKind, type WizCol } from './import-wizard-rules';
import { TemplatesService, type TplColumn } from './templates.service';
import { importMaxRows, type UploadedFile } from './upload.interceptor';
import { explainUnreadable, guardXlsx, normalizeSpreadsheetPrefixes } from './xlsx-guard';

/** FR-16: the three switches of the section `import_wizard` of ui.features (migration 1423), all off by default. */
export interface WizardSettings { auto_map: boolean; cleanup: boolean; match_lists: boolean }

const FIX_KINDS: FixKind[] = ['whitespace', 'date', 'number', 'yes_no', 'list'];
const EXAMPLES_PER_KIND = 20;
const UNMATCHED_CAP = 50;
const HEADER_SCAN_ROWS = 10;

const wizardBody = z.object({
  mode: z.enum(['analyse', 'file']),
  /** JSON object {template column code: index of the column in the file (0 based) or null}; sent by the person after reviewing the proposal. */
  mapping: z.string().max(4000).optional(),
  /** Comma separated fix kinds to apply in the cleaned file; absent = every kind that is switched on. */
  fix_kinds: z.string().max(100).optional(),
}).passthrough();

export interface WizardAnalysis {
  template_id: string;
  sheet: string;
  header_row: number;
  rows: number;
  settings: WizardSettings;
  mapping: ColumnMatch[];
  unmapped_source: { index: number; header: string }[];
  fixes: { kind: FixKind; count: number; examples: Fix[] }[];
  unmatched_values: { column: string; value: string; count: number; suggestions: { option: string; score: number }[] }[];
}

interface SourceTable { sheet: string; headerRow: number; headers: string[]; rows: unknown[][] }

/**
 * FR-16, the smart import wizard (register templates only). It reads any .xlsx the person has, proposes a column mapping, small cell fixes and list matches, and writes a cleaned
 * file in the layout of the approved template. It changes no data and starts no batch: the person uploads the cleaned file through the normal upload, so every rule, the batch
 * preview, the error report, the approvals and the undo apply as they do to any file. Each proposal kind is a switch in Settings, off by default.
 */
@Injectable()
export class ImportWizardService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly templates: TemplatesService,
  ) {}

  async settings(): Promise<WizardSettings> {
    const rows = await this.db.tx.$queryRaw<{ s: Partial<WizardSettings> | null }[]>(Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'import_wizard' AS s`);
    const s = rows[0]?.s ?? {};
    return { auto_map: s.auto_map === true, cleanup: s.cleanup === true, match_lists: s.match_lists === true };
  }

  private async aliasesOf(registerKey: string): Promise<Map<string, string[]>> {
    const rows = await this.db.tx.$queryRaw<{ code: string; import_aliases: string[] }[]>(Prisma.sql`
      SELECT code, import_aliases FROM register_fields WHERE register_key = ${registerKey} AND cardinality(import_aliases) > 0`);
    return new Map(rows.map((r) => [r.code, r.import_aliases]));
  }

  private async load(file: UploadedFile): Promise<ExcelJS.Workbook> {
    const guard = guardXlsx(file.originalname, file.buffer);
    if (!guard.ok) throw new ProblemException(422, 'template_rejected', { detail: guard.detail ?? 'The file is not accepted.', extra: { reason: guard.reason } });
    let wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
      return wb;
    } catch (first) {
      const repacked = normalizeSpreadsheetPrefixes(file.buffer);
      const plain = repacked && guardXlsx(file.originalname, repacked).ok ? repacked : null;
      if (plain) {
        try {
          wb = new ExcelJS.Workbook();
          await wb.xlsx.load(plain as unknown as ExcelJS.Buffer);
          return wb;
        } catch {
          /* falls through to the explanation below */
        }
      }
      throw new ProblemException(422, 'template_rejected', { detail: explainUnreadable(file.buffer, first).detail, extra: { reason: 'not_xlsx' } });
    }
  }

  private cellValue(cell: ExcelJS.Cell): unknown {
    const v = cell.value as unknown;
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'object') {
      const o = v as { text?: unknown; richText?: { text: string }[]; result?: unknown };
      if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join('');
      if (o.result !== undefined && o.result !== null) return o.result;
      if (typeof o.text === 'string') return o.text;
      return null;
    }
    return v;
  }

  /** The first sheet that has a header row (a row of at least two filled cells among the first rows), and the rows below it. */
  private table(wb: ExcelJS.Workbook, maxRows: number): SourceTable {
    for (const ws of wb.worksheets) {
      if (ws.state === 'hidden' || ws.state === 'veryHidden') continue;
      const width = ws.columnCount;
      const read = (n: number): unknown[] => Array.from({ length: width }, (_, i) => this.cellValue(ws.getRow(n).getCell(i + 1)));
      for (let n = 1; n <= Math.min(HEADER_SCAN_ROWS, ws.rowCount); n++) {
        const cells = read(n);
        if (cells.filter((c) => c !== null && String(c).trim() !== '').length < 2) continue;
        const rows: unknown[][] = [];
        for (let r = n + 1; r <= ws.rowCount; r++) {
          const cs = read(r);
          if (cs.every((c) => c === null || String(c).trim() === '')) continue;
          if (rows.length >= maxRows) throw problems.validation([{ path: '/file', code: 'too_many_rows', message: `The file has more than ${maxRows} data rows.` }]);
          rows.push(cs);
        }
        return { sheet: ws.name, headerRow: n, headers: cells.map((c) => (c === null ? '' : String(c).trim())), rows };
      }
    }
    throw problems.validation([{ path: '/file', code: 'no_header', message: 'No sheet with a header row was found in the file.' }]);
  }

  private wizCols(cols: TplColumn[]): WizCol[] {
    return cols.map((c) => ({ code: c.code, header: c.header, type: c.type, kind: c.kind, options: c.options, derived: c.derived, multiple: c.multiple, allow_other: c.allow_other }));
  }

  private optsFor(s: WizardSettings, kinds: Set<FixKind> | null): CleanOpts {
    const on = (k: FixKind): boolean => kinds === null || kinds.has(k);
    return {
      whitespace: s.cleanup && on('whitespace'),
      dates: s.cleanup && (on('date') || on('number')),
      lists: s.match_lists && (on('list') || on('yes_no')),
    };
  }

  private async prepare(auth: AuthContext, templateId: string, file: UploadedFile | undefined, rawBody: unknown) {
    if (!(await this.access.hasGrant(auth, 'templates', 'import'))) throw problems.forbidden('action_forbidden', 'You need to import on templates.');
    const body = parse(wizardBody, rawBody ?? {});
    if (!file || file.size === 0) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the form field "file".' }]);
    const t = await this.templates.current(templateId);
    if (!t || !t.is_active) throw problems.notFound('This template does not exist.');
    if (t.kind !== 'register') throw problems.validation([{ path: '/template_id', code: 'register_only', message: 'The wizard works on register templates. Other kinds use the plain upload.' }]);
    const settings = await this.settings();
    const wb = await this.load(file);
    const src = this.table(wb, importMaxRows());
    const cols = this.wizCols(t.columns);
    const aliases = t.register_key ? await this.aliasesOf(t.register_key) : new Map<string, string[]>();
    return { body, t, settings, src, cols, aliases };
  }

  /** The proposal: with auto_map off only an exact header match is proposed; the person can still map by hand. */
  private proposal(cols: WizCol[], src: SourceTable, aliases: Map<string, string[]>, s: WizardSettings, override: Map<string, number | null> | null): ColumnMatch[] {
    const found = mapColumns(cols, src.headers, aliases).map((m) => (s.auto_map || m.how === 'exact' ? m : { ...m, source: null, source_header: null, how: null, score: 0 }));
    if (!override) return found;
    return found.map((m) => {
      if (!override.has(m.code)) return m;
      const i = override.get(m.code) ?? null;
      return i === null || !src.headers[i] ? { ...m, source: null, source_header: null, how: null, score: 0 } : { ...m, source: i, source_header: src.headers[i]!, how: 'exact' as const, score: 1 };
    });
  }

  private parseMapping(raw: string | undefined, width: number): Map<string, number | null> | null {
    if (raw === undefined) return null;
    let j: unknown;
    try { j = JSON.parse(raw); } catch { throw problems.validation([{ path: '/mapping', code: 'invalid', message: 'The mapping is not valid JSON.' }]); }
    if (typeof j !== 'object' || j === null || Array.isArray(j)) throw problems.validation([{ path: '/mapping', code: 'invalid', message: 'The mapping is an object of column code to column number.' }]);
    const out = new Map<string, number | null>();
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      if (v !== null && !(Number.isInteger(v) && (v as number) >= 0 && (v as number) < width)) throw problems.validation([{ path: `/mapping/${k}`, code: 'invalid', message: 'A column number of the file, or null.' }]);
      out.set(k, v as number | null);
    }
    return out;
  }

  async analyse(auth: AuthContext, templateId: string, file: UploadedFile | undefined, rawBody: unknown): Promise<WizardAnalysis> {
    const { body, t, settings, src, cols, aliases } = await this.prepare(auth, templateId, file, rawBody);
    const mapping = this.proposal(cols, src, aliases, settings, this.parseMapping(body.mapping, src.headers.length));
    const opts = this.optsFor(settings, null);
    const byKind = new Map<FixKind, { count: number; examples: Fix[] }>();
    const unmatched = new Map<string, { column: string; value: string; count: number }>();
    for (const row of src.rows) {
      for (const m of mapping) {
        if (m.source === null) continue;
        const col = cols.find((c) => c.code === m.code)!;
        const c = cleanCell(col, row[m.source], opts);
        for (const f of c.fixes) {
          const e = byKind.get(f.kind) ?? { count: 0, examples: [] };
          e.count += 1;
          if (e.examples.length < EXAMPLES_PER_KIND && !e.examples.some((x) => x.before === f.before && x.after === f.after)) e.examples.push(f);
          byKind.set(f.kind, e);
        }
        if (c.unmatched && settings.match_lists && col.options && col.options.length > 0) {
          const key = `${m.code}\u0000${String(c.value)}`;
          const u = unmatched.get(key) ?? { column: m.code, value: String(c.value), count: 0 };
          u.count += 1;
          unmatched.set(key, u);
        }
      }
    }
    const used = new Set(mapping.map((m) => m.source).filter((x): x is number => x !== null));
    const out: WizardAnalysis = {
      template_id: t.template_id,
      sheet: src.sheet,
      header_row: src.headerRow,
      rows: src.rows.length,
      settings,
      mapping,
      unmapped_source: src.headers.map((header, index) => ({ index, header })).filter((h) => h.header !== '' && !used.has(h.index)),
      fixes: FIX_KINDS.filter((k) => byKind.has(k)).map((k) => ({ kind: k, ...byKind.get(k)! })),
      unmatched_values: [...unmatched.values()].sort((a, b) => b.count - a.count).slice(0, UNMATCHED_CAP).map((u) => ({
        ...u, suggestions: closest(u.value, cols.find((c) => c.code === u.column)?.options ?? []),
      })),
    };
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('import_wizard.analyse', 'template', ${t.template_id}::text, NULL, ${JSON.stringify({ rows: out.rows, mapped: mapping.filter((m) => m.source !== null).length })}::jsonb, NULL)`);
    return out;
  }

  /** The cleaned file, in the layout and with the header of the approved template. Cells the person did not map stay empty. */
  async file(auth: AuthContext, templateId: string, file: UploadedFile | undefined, rawBody: unknown): Promise<{ buffer: Buffer; fileName: string }> {
    const { body, t, settings, src, cols, aliases } = await this.prepare(auth, templateId, file, rawBody);
    let kinds: Set<FixKind> | null = null;
    if (body.fix_kinds !== undefined) {
      const asked = body.fix_kinds.split(',').map((k) => k.trim()).filter(Boolean);
      const bad = asked.filter((k) => !FIX_KINDS.includes(k as FixKind));
      if (bad.length) throw problems.validation([{ path: '/fix_kinds', code: 'invalid', message: `Unknown fix kind: ${bad[0]}.` }]);
      kinds = new Set(asked as FixKind[]);
    }
    const mapping = this.proposal(cols, src, aliases, settings, this.parseMapping(body.mapping, src.headers.length));
    const opts = this.optsFor(settings, kinds);
    const layout = src.rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const m of mapping) {
        if (m.source === null) continue;
        const col = cols.find((c) => c.code === m.code)!;
        let v = cleanCell(col, row[m.source], opts).value;
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        out[m.code] = v;
        if (col.kind === 'site') out['site_code'] = v;
        if (col.kind === 'record_type') out['record_type'] = v;
      }
      return out;
    });
    const me = await this.db.tx.$queryRaw<{ employee_id: string | null }[]>(Prisma.sql`SELECT employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
    const buffer = await this.templates.build(t, t.columns, layout, { prefill: false, employeeId: me[0]?.employee_id?.trim() ?? null, issuedAt: new Date() });
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('import_wizard.file', 'template', ${t.template_id}::text, NULL, ${JSON.stringify({ rows: layout.length })}::jsonb, NULL)`);
    return { buffer, fileName: `${t.template_id}_cleaned_${new Date().toISOString().slice(0, 10)}.xlsx` };
  }
}
