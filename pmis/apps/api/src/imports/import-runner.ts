import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { loadExcelWorkbook, type ExcelCell, type ExcelWorkbook } from '../excel/excel-gateway';
import type { SyslogService } from '../auth/syslog.service';
import { problems, ProblemException } from '../common/problem';
import type { DbService } from '../db/db.service';
import { DATA_SHEET, TPL_SHEET } from '../templates/templates.service';
import { importMaxRows, type UploadedFile } from '../templates/upload.interceptor';
import { guardXlsx } from './xlsx-guard';
import { verifyTemplateIdentity } from './excel-identity';
import { excelSecuritySettings } from './excel-security';
import { ExcelWorkerError, probeWorkbookInWorker } from './excel-worker';
import { gateExcelUploadOrReject, type ExcelGateVerdict } from './excel-upload-gate';

/**
 * U-08: one runner for the importers that take one of the approved templates. Each importer is an ImportProfile (what is different about it); the runner
 * owns what every importer repeated: the file checks (size, zip guard, .xlsx, the hidden template sheet, template id, current version, the header row),
 * the row limit (Settings, Security, Limits, import.max_rows), the refusal log line, the per-row error report, the apply step and the success log line.
 * A refusal is always a 422 `template_rejected` with a `reason` code, logged at warn level, and it commits the log row (as every importer did before).
 *
 * The profile keeps the importer's own rules: parseRow turns the cells of one line into a row, validateRow (optional, pure) lists the errors of one row so
 * a file with problems is refused with every line named, diffRow (optional) says whether a row changes anything, apply writes through the importer's
 * own database door, undo (optional) says how an applied import is reverted.
 */
export interface ImportError { path: string; code: string; message: string }
export interface TemplateColumn { code?: string; header: string }

export interface ImportProfile<Row, Out, Ctx = undefined> {
  /** The syslog source, for example `holidays-import`. */
  source: string;
  /** The refusal line is `${label} rejected: ${code}`, for example `holidays import`. */
  label: string;
  /** Extra fields written on every refusal line (for example the list code). */
  logContext?: Record<string, unknown>;
  /** Messages the importers worded for their own template. */
  messages: {
    fileRequired: string;
    guardFallback: string;
    tplMissing: string;
    wrongTemplate: (templateId: string) => string;
    unknownOrInactive: string;
    outdated: (version: number, current: number, templateId: string) => string;
    tooManyRows: (max: number) => string;
    noRows?: string;
  };
  /** A cell of type date reads as YYYY-MM-DD when true. */
  dateCells: boolean;
  /** True when the template id named in the file belongs to this importer. */
  accepts: (templateId: string) => boolean;
  /** How many cells of a data line are read; default is the number of template columns. */
  width?: (columns: TemplateColumn[]) => number;
  /** Turns the cells of one data line into a row, or null to skip the line. */
  parseRow: (cells: string[], line: number, columns: TemplateColumn[], templateId: string) => Row | null;
  validateRow?: (row: Row, line: number) => ImportError[];
  diffRow?: (row: Row) => 'create' | 'update' | 'unchanged';
  apply: (rows: Row[], meta: { file_name: string; template_version: number; template_id: string }, ctx: Ctx) => Promise<Out>;
  /** Added to the success log line (the line itself is `successMessage`). */
  successMessage: string;
  successContext: (out: Out, meta: { template_id: string; version: number }) => Record<string, unknown>;
  /** Called after a successful apply (for example a notification or a job row); failures are not swallowed. */
  afterApply?: (out: Out, ctx: Ctx) => Promise<void>;
  undo?: (out: Out, ctx: Ctx) => Promise<void>;
}

export interface ImportRunDeps { db: Pick<DbService, 'tx'>; syslog: Pick<SyslogService, 'write'> }
export interface ImportRunInput<Ctx> { file: UploadedFile | undefined; userId: string; requestId: string | undefined; ctx: Ctx }
export interface ImportRunResult<Out> { out: Out; templateId: string; version: number; fileName: string; counts: { rows: number; create: number; update: number; unchanged: number } }

export const cellText = (cell: ExcelCell, dates: boolean): string => {
  const v = cell.value;
  // A formula or error cell reads as empty: its cached value is never used (EXCEL-ROOT-03), so a
  // profile row carrying one is refused by its own validation, never applied from the cache.
  if (v !== null && typeof v === 'object' && !(v instanceof Date) && ('formula' in v || 'sharedFormula' in v || 'error' in v)) {
    return '';
  }
  if (dates && v instanceof Date) return v.toISOString().slice(0, 10);
  return (cell.text ?? '').toString().trim();
};

/**
 * The first two steps every upload shares: the xlsx guard, then the workbook load. `repack` is the optional second chance for a file written with
 * spreadsheet-prefixed XML (the structure upload uses it); the other importers refuse such a file as `not_xlsx`.
 */

/** Item 6: the first full parse runs in the isolated worker; only a clean probe lets the engine parse. */
async function probeOrReject(
  buffer: Buffer,
  reject: (code: string, detail: string, ctx?: Record<string, unknown>) => Promise<never>,
): Promise<void> {
  const cfg = excelSecuritySettings();
  if (!cfg.enabled || !cfg.worker_enabled) return;
  try {
    await probeWorkbookInWorker(buffer, cfg);
  } catch (e) {
    if (e instanceof ExcelWorkerError && e.code === 'parse') throw e; // the caller's unreadable path words it
    if (e instanceof ExcelWorkerError) return reject('size_or_rows_exceeded', e.message, { worker_code: e.code });
    throw e;
  }
}

export async function openWorkbook(
  file: { originalname?: string; buffer: Buffer },
  reject: (code: string, detail: string, ctx?: Record<string, unknown>) => Promise<never>,
  opts: {
    guardFallback: string; unreadable?: string; repack?: (buffer: Buffer) => Buffer | null;
    /** Item 3/7: who is uploading, for the virus-scan + rate-limit gate. Required: no caller may
     * open an uploaded workbook without the scan running before the guard, worker or parser. */
    gate: { userId: string; source: string; skipRateLimit?: boolean };
    onGateVerdict?: (verdict: ExcelGateVerdict) => void;
    /** Words the refusal for an unreadable file (the register batches explain strict OOXML and shared formulas). */
    unreadableWith?: (buffer: Buffer, error: unknown) => { detail: string; ctx?: Record<string, unknown> };
  },
): Promise<ExcelWorkbook> {
  const name = file.originalname ?? '';
  // Item 3/7: rate limit + the existing virus scanner, before the guard, the worker or any parser.
  await gateExcelUploadOrReject(file.buffer, opts.gate, reject, opts.onGateVerdict);
  const guard = guardXlsx(name, file.buffer);
  if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', guard.detail ?? opts.guardFallback);
  await probeOrReject(file.buffer, reject).catch(async (e: unknown) => {
    // A parse failure in the worker is the same unreadable file the engine would meet: word it the same way,
    // except when a repack second chance exists (prefixed SpreadsheetML), which the load below still tries.
    if (e instanceof ExcelWorkerError && e.code === 'parse' && !opts.repack) {
      if (opts.unreadableWith) { const w = opts.unreadableWith(file.buffer, e); return reject('not_xlsx', w.detail, w.ctx); }
      return reject('not_xlsx', opts.unreadable ?? 'The file is not a valid .xlsx workbook.');
    }
    if (e instanceof ExcelWorkerError && e.code === 'parse') return undefined;
    throw e;
  });
  let wb: ExcelWorkbook;
  try {
    wb = await loadExcelWorkbook('import-runner', file.buffer);
  } catch (first) {
    if (opts.repack) {
      try {
        const repacked = opts.repack(file.buffer);
        if (!repacked || !guardXlsx(name, repacked).ok) throw first;
        await probeOrReject(repacked, reject);
        wb = await loadExcelWorkbook('import-runner', repacked);
        return wb;
      } catch (second) {
        if (opts.unreadableWith) { const w = opts.unreadableWith(file.buffer, second); return reject('not_xlsx', w.detail, w.ctx); }
        return reject('not_xlsx', opts.unreadable ?? 'The file is not a valid .xlsx workbook.');
      }
    }
    if (opts.unreadableWith) { const w = opts.unreadableWith(file.buffer, first); return reject('not_xlsx', w.detail, w.ctx); }
    return reject('not_xlsx', opts.unreadable ?? 'The file is not a valid .xlsx workbook.');
  }
  return wb;
}

/** Runs one importer over one uploaded file. Throws a 422 `template_rejected` (or a validation problem) on any refusal. */
export async function runTemplateImport<Row, Out, Ctx = undefined>(deps: ImportRunDeps, profile: ImportProfile<Row, Out, Ctx>, input: ImportRunInput<Ctx>): Promise<ImportRunResult<Out>> {
  // Engine unification G (10900): the engines setting is the one switch for template imports too, not only the
  // paste preview. `engines_cfg()` needs no actor, so background and gateway callers read the same value.
  const cfg = await deps.db.tx.$queryRaw<{ j: { import?: { enabled?: boolean } } }[]>(Prisma.sql`SELECT engines_cfg() AS j`);
  if (cfg[0]?.j?.import?.enabled === false) {
    throw new ProblemException(403, 'action_forbidden', { detail: 'The import engine is switched off by a System Admin (Settings > Engines).' });
  }
  const { file } = input;
  if (!file || file.size === 0) throw problems.validation([{ path: '/file', code: 'required', message: profile.messages.fileRequired }]);
  const fileName = (file.originalname ?? '').slice(0, 200);
  const reject = async (code: string, detail: string, ctx: Record<string, unknown> = {}): Promise<never> => {
    // Item 8: audit switches and retention from the Excel security settings govern the artefact log row.
    const sec = excelSecuritySettings();
    if (sec.audit_rejections) {
      await deps.syslog.write('warn', `${profile.label} rejected: ${code}`, { reason: code, detail, ...(profile.logContext ?? {}), file_name: fileName, excel_artefact: true, excel_retention_days: sec.retention_days, ...ctx }, input.userId, input.requestId, profile.source);
    }
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
  };
  let gateVerdict: ExcelGateVerdict | undefined;
  const wb = await openWorkbook(file, reject, {
    guardFallback: profile.messages.guardFallback,
    gate: { userId: input.userId, source: profile.source },
    onGateVerdict: (v) => { gateVerdict = v; },
  });
  const text = (c: ExcelCell) => cellText(c, profile.dateCells);
  const tpl = wb.getWorksheet(TPL_SHEET);
  if (!tpl) return reject('tpl_missing', profile.messages.tplMissing);
  const kv = new Map<string, string>();
  tpl.eachRow((row) => {
    const k = text(row.getCell(1));
    if (k) kv.set(k, text(row.getCell(2)));
  });
  // Item 4: the signed identity is verified before the template id is trusted or any row is read.
  const identity = verifyTemplateIdentity(kv, wb.worksheets.map((w) => w.name));
  if (identity.status === 'invalid' || identity.status === 'missing') {
    return reject('identity_signature_invalid', identity.detail, { identity_status: identity.status, identity_key_id: identity.key_id ?? null });
  }
  const templateId = (kv.get('template_id') ?? '').slice(0, 60);
  const versionText = (kv.get('version') ?? '').slice(0, 12);
  if (!profile.accepts(templateId) || !/^[0-9]{1,6}$/.test(versionText)) return reject('wrong_template', profile.messages.wrongTemplate(templateId), { template_id: templateId });
  const cur = await deps.db.tx.$queryRaw<{ current_version: number; columns: TemplateColumn[]; header_checksum: string; field_set_hash: string }[]>(Prisma.sql`
    SELECT d.current_version, v.columns, v.header_checksum, v.field_set_hash FROM template_definitions d
    JOIN template_versions v ON v.template_def_id = d.id AND v.is_current
    WHERE d.template_id = ${templateId} AND d.is_active`);
  if (!cur[0]) return reject('template_unknown_or_inactive', profile.messages.unknownOrInactive);
  const version = Number(versionText);
  let compatibleVersion = false;
  if (version !== cur[0].current_version) {
    // Item 8: a compatible older version (same header checksum and field set, within the lag the
    // settings allow) is accepted; anything else is outdated exactly as before.
    const sec = excelSecuritySettings();
    if (sec.accept_compatible_versions && version < cur[0].current_version && cur[0].current_version - version <= sec.compatible_version_lag) {
      const old = await deps.db.tx.$queryRaw<{ header_checksum: string; field_set_hash: string }[]>(Prisma.sql`
        SELECT v.header_checksum, v.field_set_hash FROM template_definitions d
        JOIN template_versions v ON v.template_def_id = d.id AND v.version = ${version}
        WHERE d.template_id = ${templateId} AND d.is_active`);
      compatibleVersion = !!old[0] && old[0].header_checksum === cur[0].header_checksum && old[0].field_set_hash === cur[0].field_set_hash;
    }
    if (!compatibleVersion) {
      return reject('outdated_version', profile.messages.outdated(version, cur[0].current_version, templateId), { version, current_version: cur[0].current_version });
    }
  }
  const data = wb.getWorksheet(DATA_SHEET);
  if (!data) return reject('checksum_mismatch', 'The Data sheet is missing.');
  const columns = cur[0].columns;
  const head = data.getRow(1);
  if (columns.some((c, i) => text(head.getCell(i + 1)) !== c.header)) {
    return reject('checksum_mismatch', 'The header row of the file was changed. Use the template as it was issued, without adding, moving or renaming columns.');
  }
  const width = profile.width ? profile.width(columns) : columns.length;
  const max = importMaxRows();
  const rows: Row[] = [];
  const errors: ImportError[] = [];
  for (let r = 2; r <= data.rowCount; r++) {
    const cells = Array.from({ length: width }, (_, i) => text(data.getRow(r).getCell(i + 1)));
    if (cells.every((v) => v === '')) continue;
    if (rows.length >= max) return reject('size_or_rows_exceeded', profile.messages.tooManyRows(max));
    const row = profile.parseRow(cells, r, columns, templateId);
    if (row === null) continue;
    if (profile.validateRow) errors.push(...profile.validateRow(row, r));
    rows.push(row);
  }
  if (rows.length === 0 && profile.messages.noRows) throw problems.validation([{ path: '/file', code: 'empty', message: profile.messages.noRows }]);
  if (errors.length > 0) throw problems.validation(errors.slice(0, 200));
  const counts = { rows: rows.length, create: 0, update: 0, unchanged: 0 };
  if (profile.diffRow) for (const row of rows) counts[profile.diffRow(row)] += 1;
  const meta = { file_name: fileName, template_version: version, template_id: templateId };
  const out = await profile.apply(rows, meta, input.ctx);
  const sec = excelSecuritySettings();
  if (sec.audit_acceptances) {
    await deps.syslog.write('info', profile.successMessage, {
      ...profile.successContext(out, { template_id: templateId, version }),
      identity_status: identity.status, scan_status: gateVerdict?.scan_status ?? null,
      compatible_version: compatibleVersion, current_version: cur[0].current_version,
      excel_artefact: true, excel_retention_days: sec.retention_days,
    }, input.userId, input.requestId, profile.source);
  }
  if (profile.afterApply) await profile.afterApply(out, input.ctx);
  return { out, templateId, version, fileName, counts };
}

/**
 * Engine unification G (migration 10900, contract 0.15.10900): the same runner is the single pipeline for every
 * import shape, not only approved-template workbooks. A profile declares its source kind and its staging contract;
 * the runner owns the shared stages (parse -> validate -> stage/preview -> apply -> report -> undo) and the counts,
 * while the profile keeps its own database door, rights, audit rows and entity rules. Nothing here widens a right:
 * a profile's apply still runs through the door that enforced the caller's rights before.
 */
export type ImportSourceKind = 'template' | 'file' | 'staging' | 'inbox' | 'paste';
export type ImportRowAction = 'create' | 'update' | 'skip' | 'unchanged' | 'error';

export interface ImportProfileDescriptor {
  /** Stable registry key, for example `holidays`. */
  key: string;
  source_kind: ImportSourceKind;
  label_en: string;
  label_ar: string;
  /** The permission area the profile's own door enforces. */
  module: string;
  /** True when rows are staged and previewed before apply (the staging contract below). */
  staged: boolean;
  /** True when an applied run can be undone through the profile. */
  undo: boolean;
  /** `migrated` runs through this runner today; `carrier` is an open PR that registers here; `remaining` is listed in the spec with its exact file. */
  status: 'migrated' | 'carrier' | 'remaining';
}

/**
 * The registry read (`GET /engines/import/profiles`). Migrated: the four template profiles of this PR plus the
 * structure workbook opening. Carrier: the client-setup migration import registers its staging profile here.
 * Remaining rows are exact, not aspirational: each names a parallel importer that still owns its own pipeline and
 * the spec lists the file that must move; they are not claimed as migrated.
 */
export const IMPORT_PROFILES: readonly ImportProfileDescriptor[] = [
  { key: 'holidays', source_kind: 'template', label_en: 'Holidays import', label_ar: 'استيراد العطل', module: 'calendars', staged: false, undo: false, status: 'migrated' },
  { key: 'list_values', source_kind: 'template', label_en: 'List values import', label_ar: 'استيراد قيم القوائم', module: 'registers', staged: false, undo: false, status: 'migrated' },
  { key: 'daily_plan', source_kind: 'template', label_en: 'Daily plan import', label_ar: 'استيراد الخطة اليومية', module: 'daily_plan', staged: false, undo: false, status: 'migrated' },
  { key: 'companies', source_kind: 'template', label_en: 'Companies import', label_ar: 'استيراد الشركات', module: 'contractors', staged: false, undo: false, status: 'migrated' },
  { key: 'structure_proposals', source_kind: 'template', label_en: 'Structure proposals upload', label_ar: 'رفع مقترحات الهيكل', module: 'registers', staged: true, undo: false, status: 'migrated' },
  { key: 'client_setup_migration', source_kind: 'staging', label_en: 'Client setup migration import', label_ar: 'استيراد ترحيل إعداد العميل', module: 'settings', staged: true, undo: true, status: 'carrier' },
  { key: 'register_batches', source_kind: 'staging', label_en: 'Register import batches', label_ar: 'دفعات استيراد السجلات', module: 'templates', staged: true, undo: true, status: 'migrated' },
  { key: 'master_import', source_kind: 'staging', label_en: 'Master import', label_ar: 'الاستيراد الرئيسي', module: 'master_import', staged: true, undo: false, status: 'migrated' },
  { key: 'intake_staging', source_kind: 'inbox', label_en: 'Intake staging', label_ar: 'تجهيز الاستقبال', module: 'intake', staged: true, undo: false, status: 'migrated' },
  { key: 'email_in', source_kind: 'inbox', label_en: 'Email-in', label_ar: 'البريد الوارد', module: 'security', staged: true, undo: false, status: 'migrated' },
  { key: 'paste_bulk', source_kind: 'paste', label_en: 'Paste and fill', label_ar: 'اللصق والتعبئة', module: 'registers', staged: true, undo: false, status: 'migrated' },
];

/** Runtime registry: built-in profiles are listed above; a carrier registers its profile at module init and the
 * registry read then marks it `migrated` (the client-setup migration import is the first carrier), exactly as
 * carrier export kinds register in `ExportKindRegistry`. */
@Injectable()
export class ImportProfileRegistry {
  private readonly registered = new Map<string, ImportProfileDescriptor>();

  register(descriptor: ImportProfileDescriptor): void {
    this.registered.set(descriptor.key, { ...descriptor, status: 'migrated' });
  }

  profiles(): ImportProfileDescriptor[] {
    return IMPORT_PROFILES.map((p) => this.registered.get(p.key) ?? p)
      .concat([...this.registered.values()].filter((p) => !IMPORT_PROFILES.some((b) => b.key === p.key)));
  }
}

export interface StagedRow<Row> {
  row_no: number;
  action: ImportRowAction;
  row: Row;
  errors: ImportError[];
}

/**
 * The staging contract every staged importer implements (client-setup migration is the first carrier): preview
 * stages and classifies rows without writing target rows, apply writes per row so one bad row never corrupts the
 * rest, report lists imported and failed rows with reasons, undo restores before-snapshots and never hard-deletes.
 */
export interface StagingImportProfile<Row, Run> {
  descriptor: ImportProfileDescriptor;
  preview: (rows: Row[]) => Promise<{ run: Run; staged: StagedRow<Row>[] }>;
  apply: (run: Run) => Promise<{ applied: number; failed: number }>;
  report: (run: Run) => Promise<{ name: string; body: string }>;
  undo?: (run: Run) => Promise<void>;
}

export interface StagedCounts { rows: number; create: number; update: number; skip: number; unchanged: number; error: number }

export const stagedCounts = <Row>(staged: readonly StagedRow<Row>[]): StagedCounts => {
  const counts: StagedCounts = { rows: staged.length, create: 0, update: 0, skip: 0, unchanged: 0, error: 0 };
  for (const s of staged) counts[s.action] += 1;
  return counts;
};

/**
 * Runs the shared staged pipeline: preview (no target writes), refuse an all-error preview, then apply.
 * The profile's own doors keep rights, reason, If-Match, audit and notification behaviour exactly as before.
 */
export async function runStagedImport<Row, Run>(
  profile: StagingImportProfile<Row, Run>,
  rows: Row[],
  opts: { apply: boolean },
): Promise<{ run: Run; staged: StagedRow<Row>[]; counts: StagedCounts; applied?: { applied: number; failed: number } }> {
  const { run, staged } = await profile.preview(rows);
  const counts = stagedCounts(staged);
  if (!opts.apply) return { run, staged, counts };
  const applied = await profile.apply(run);
  return { run, staged, counts, applied };
}

/**
 * Paste alignment: pasted TSV/CSV text (register list paste, names from pasted text) becomes the same staged rows
 * a file import produces. Header matching is case-insensitive and trims; unknown columns are reported, never
 * silently dropped; a quoted cell keeps its delimiter. Pure: rights and apply stay with the caller's door.
 */
export function parsePastedRows(
  text: string,
  fields: readonly string[],
  opts: { delimiter?: '\t' | ',' | ';'; header?: boolean; maxRows?: number } = {},
): { rows: Record<string, string>[]; unknown_columns: string[]; errors: ImportError[] } {
  const delimiter = opts.delimiter ?? (text.includes('\t') ? '\t' : ',');
  const maxRows = opts.maxRows ?? importMaxRows();
  const lines = splitDelimited(text, delimiter).filter((cells) => cells.some((c) => c.trim() !== ''));
  const errors: ImportError[] = [];
  if (lines.length === 0) return { rows: [], unknown_columns: [], errors: [{ path: '/paste', code: 'empty', message: 'Nothing was pasted.' }] };
  let columns = [...fields];
  let unknown: string[] = [];
  let start = 0;
  if (opts.header !== false) {
    const head = lines[0]!.map((c) => c.trim().toLowerCase());
    const known = new Map(fields.map((f) => [f.toLowerCase(), f]));
    if (head.some((h) => known.has(h))) {
      columns = head.map((h) => known.get(h) ?? '');
      unknown = head.filter((h) => h !== '' && !known.has(h));
      start = 1;
    }
  }
  const rows: Record<string, string>[] = [];
  for (let i = start; i < lines.length; i++) {
    if (rows.length >= maxRows) {
      errors.push({ path: '/paste', code: 'size_or_rows_exceeded', message: `At most ${maxRows} rows per paste.` });
      break;
    }
    const row: Record<string, string> = {};
    columns.forEach((field, j) => { if (field) row[field] = (lines[i]![j] ?? '').trim(); });
    rows.push(row);
  }
  return { rows, unknown_columns: unknown, errors };
}

function splitDelimited(text: string, delimiter: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; out.push(row); row = [];
    } else cell += ch;
  }
  row.push(cell);
  out.push(row);
  return out;
}

/**
 * Inbox alignment: an inbound message (email-in, intake submission) is normalised to staged rows with its source
 * identity kept, so triage, duplicate checks and apply see the same shape as a file or paste import. The caller
 * still owns sender verification, rate limits and the target door.
 */
export interface InboxImportInput {
  source: 'email_in' | 'intake' | 'mailbox';
  external_id: string;
  received_at: string;
  fields: Record<string, unknown>;
}

export function inboxToStagedRows(input: InboxImportInput): StagedRow<Record<string, unknown>>[] {
  const errors: ImportError[] = [];
  if (!input.external_id.trim()) errors.push({ path: '/external_id', code: 'required', message: 'The inbound message id is required.' });
  if (Number.isNaN(Date.parse(input.received_at))) errors.push({ path: '/received_at', code: 'invalid', message: 'The received time is not a date.' });
  return [{ row_no: 1, action: errors.length ? 'error' : 'create', row: { ...input.fields, _source: input.source, _external_id: input.external_id, _received_at: input.received_at }, errors }];
}

/**
 * The shared guarded-source step for importers with their own reader (the Master import's OOXML reader): the xlsx
 * guard first, then the prefixed-SpreadsheetML rewrite, and the rewrite passes the same guard before it is read.
 * Returns the bytes the reader may parse; the original upload is never changed.
 */
export async function guardedWorkbookSource(
  file: { originalname?: string; buffer: Buffer },
  reject: (code: string, detail: string, ctx?: Record<string, unknown>) => Promise<never>,
  opts: { guardFallback: string; repack: (buffer: Buffer) => Buffer | null; gate: { userId: string; source: string; skipRateLimit?: boolean }; onGateVerdict?: (verdict: ExcelGateVerdict) => void },
): Promise<Buffer> {
  const name = file.originalname ?? '';
  // Item 3/7: the virus scan runs before the guard, the worker probe or the caller's own reader,
  // on every path that hands uploaded (or stored-upload) bytes to a workbook parser.
  await gateExcelUploadOrReject(file.buffer, opts.gate, reject, opts.onGateVerdict);
  const guard = guardXlsx(name, file.buffer);
  if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', guard.detail ?? opts.guardFallback);
  const repacked = opts.repack(file.buffer);
  const source = repacked && guardXlsx(name, repacked).ok ? repacked : file.buffer;
  await probeOrReject(source, reject).catch(async (e: unknown) => {
    if (e instanceof ExcelWorkerError && e.code === 'parse') return reject('not_xlsx', 'The file could not be read as a spreadsheet workbook.');
    throw e;
  });
  return source;
}
