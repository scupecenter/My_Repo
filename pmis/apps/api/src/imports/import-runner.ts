import { Prisma } from '../generated/prisma/client';
import ExcelJS from 'exceljs';
import type { SyslogService } from '../auth/syslog.service';
import { problems, ProblemException } from '../common/problem';
import type { DbService } from '../db/db.service';
import { DATA_SHEET, TPL_SHEET } from '../templates/templates.service';
import { importMaxRows, type UploadedFile } from '../templates/upload.interceptor';
import { guardXlsx } from '../templates/xlsx-guard';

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

export const cellText = (cell: ExcelJS.Cell, dates: boolean): string => {
  if (dates) {
    const v = cell.value;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
  }
  return (cell.text ?? '').toString().trim();
};

/**
 * The first two steps every upload shares: the xlsx guard, then the workbook load. `repack` is the optional second chance for a file written with
 * spreadsheet-prefixed XML (the structure upload uses it); the other importers refuse such a file as `not_xlsx`.
 */
export async function openWorkbook(
  file: { originalname?: string; buffer: Buffer },
  reject: (code: string, detail: string) => Promise<never>,
  opts: { guardFallback: string; unreadable?: string; repack?: (buffer: Buffer) => Buffer | null },
): Promise<ExcelJS.Workbook> {
  const name = file.originalname ?? '';
  const guard = guardXlsx(name, file.buffer);
  if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', guard.detail ?? opts.guardFallback);
  let wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
  } catch {
    if (!opts.repack) return reject('not_xlsx', opts.unreadable ?? 'The file is not a valid .xlsx workbook.');
    try {
      const repacked = opts.repack(file.buffer);
      if (!repacked || !guardXlsx(name, repacked).ok) throw new Error('unreadable');
      wb = new ExcelJS.Workbook();
      await wb.xlsx.load(repacked as unknown as ExcelJS.Buffer);
    } catch {
      return reject('not_xlsx', opts.unreadable ?? 'The file is not a valid .xlsx workbook.');
    }
  }
  return wb;
}

/** Runs one importer over one uploaded file. Throws a 422 `template_rejected` (or a validation problem) on any refusal. */
export async function runTemplateImport<Row, Out, Ctx = undefined>(deps: ImportRunDeps, profile: ImportProfile<Row, Out, Ctx>, input: ImportRunInput<Ctx>): Promise<ImportRunResult<Out>> {
  const { file } = input;
  if (!file || file.size === 0) throw problems.validation([{ path: '/file', code: 'required', message: profile.messages.fileRequired }]);
  const fileName = (file.originalname ?? '').slice(0, 200);
  const reject = async (code: string, detail: string, ctx: Record<string, unknown> = {}): Promise<never> => {
    await deps.syslog.write('warn', `${profile.label} rejected: ${code}`, { reason: code, detail, ...(profile.logContext ?? {}), file_name: fileName, ...ctx }, input.userId, input.requestId, profile.source);
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
  };
  const wb = await openWorkbook(file, reject, { guardFallback: profile.messages.guardFallback });
  const text = (c: ExcelJS.Cell) => cellText(c, profile.dateCells);
  const tpl = wb.getWorksheet(TPL_SHEET);
  if (!tpl) return reject('tpl_missing', profile.messages.tplMissing);
  const kv = new Map<string, string>();
  tpl.eachRow((row) => {
    const k = text(row.getCell(1));
    if (k) kv.set(k, text(row.getCell(2)));
  });
  const templateId = (kv.get('template_id') ?? '').slice(0, 60);
  const versionText = (kv.get('version') ?? '').slice(0, 12);
  if (!profile.accepts(templateId) || !/^[0-9]{1,6}$/.test(versionText)) return reject('wrong_template', profile.messages.wrongTemplate(templateId), { template_id: templateId });
  const cur = await deps.db.tx.$queryRaw<{ current_version: number; columns: TemplateColumn[] }[]>(Prisma.sql`
    SELECT d.current_version, v.columns FROM template_definitions d
    JOIN template_versions v ON v.template_def_id = d.id AND v.is_current
    WHERE d.template_id = ${templateId} AND d.is_active`);
  if (!cur[0]) return reject('template_unknown_or_inactive', profile.messages.unknownOrInactive);
  const version = Number(versionText);
  if (version !== cur[0].current_version) {
    return reject('outdated_version', profile.messages.outdated(version, cur[0].current_version, templateId), { version, current_version: cur[0].current_version });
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
  await deps.syslog.write('info', profile.successMessage, profile.successContext(out, { template_id: templateId, version }), input.userId, input.requestId, profile.source);
  if (profile.afterApply) await profile.afterApply(out, input.ctx);
  return { out, templateId, version, fileName, counts };
}
