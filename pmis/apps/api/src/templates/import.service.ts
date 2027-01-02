import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { authorizeExcelSurface, createExcelWorkbook, writeExcelWorkbookBuffer, type ExcelCell, type ExcelRow, type ExcelWorkbook } from '../excel/excel-gateway';
import { z } from 'zod';
import { headersMatchWithAliases } from './header-aliases';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { sha256Hex } from '../common/sha256';
import { ProblemException } from '../common/problem';
import { DoorService } from '../platform/db-door';
import { DbService } from '../db/db.service';
import { TaskViewService, UserRefDto } from '../documents/task-view.service';
import { DocumentsService } from '../documents/documents.service';
import { ImportJobsService } from './import-jobs.service';
import { LISTS_SHEET, MASTER_INFO_PREFILLED, STREAM_INFO_PREFILLED, TemplatesService, TplColumn, TplCompat, TplPart } from './templates.service';
import { DATA_SHEET, TPL_SHEET } from '../common/template-sheets';
import { UploadedFile, importMaxRows } from '../imports/upload.interceptor';
import { openWorkbook } from '../imports/import-runner';
import { excelAuditContext } from '../imports/excel-security';
import { verifyTemplateIdentityRouted } from '../imports/excel-identity';

export type RejectReason =
  | 'size_or_rows_exceeded' | 'tpl_missing' | 'template_unknown_or_inactive' | 'outdated_version' | 'wrong_template' | 'checksum_mismatch' | 'import_not_allowed'
  | 'not_xlsx' | 'macros_not_allowed' | 'tpl_invalid' | 'identity_signature_invalid';

/** 0083: an upload is staged in the background above this many times imports.async_rows data rows (default 4 x 50 = 200). */
const UPLOAD_ASYNC_FACTOR = 4;

/** 0083: the data rows above which an upload is staged in the background (UPLOAD_ASYNC_FACTOR x imports.async_rows, default 200). */
export async function uploadAsyncRows(db: DbService): Promise<number> {
  const r = await db.tx.$queryRaw<{ r: { async_rows?: number } | null }[]>(Prisma.sql`SELECT imports_async_json() AS r`);
  const n = Number(r[0]?.r?.async_rows);
  return UPLOAD_ASYNC_FACTOR * (Number.isFinite(n) && n > 0 ? n : 50);
}

const BATCH_STATUSES = ['parsing', 'validated', 'in_review', 'in_approval', 'partially_approved', 'approved', 'rejected', 'applied', 'undone', 'failed', 'discarded', 'processing'];

const uploadBody = z.object({
  template_id: z.string().max(60).optional(), task_id: z.guid().optional(), mode: z.enum(['submit', 'draft']).optional(),
  // Q462 (0073): "historical load: accept without documents", a System Admin under the open waiver
  historical_load_reason: z.string().trim().min(3).max(2000).optional(),
}).passthrough();
const decisionBody = z
  .object({
    action: z.enum(['review', 'approve', 'reject', 'discard', 'admin_approve']),
    scope: z.enum(['all', 'rows']),
    rows: z.array(z.object({ row_id: z.guid(), decision: z.enum(['approved', 'rejected']), note: z.string().max(1000).optional() }).strict()).max(2000).optional(),
    note: z.string().max(2000).optional(),
  })
  .strict();

interface BatchRow {
  id: string;
  template_id: string;
  template_version: number;
  source: string;
  file_name: string;
  status: string;
  uploaded_by: string;
  created_at: Date;
  version: number;
  task_id: string | null;
  site_id: string | null;
  register_key: string | null;
  entity: string | null;
  stream_code: string | null;
  group_id: string | null;
  part_sheet: string | null;
  note: string | null;
  module_key: string | null;
  mode: string;
  file_template_version: number | null;
  historical_load: boolean;
  historical_cutoff: string | null;
  historical_reason: string | null;
  historical_marked_by: string | null;
  historical_marked_at: Date | null;
  import_notes: { code: string; count: number }[] | null;
  c_create: bigint; c_update: bigint; c_unchanged: bigint; c_error: bigint; c_pending: bigint; c_approved: bigint; c_rejected: bigint; c_held: bigint; c_saved: bigint; c_admin_approved: bigint; c_incomplete: bigint; c_duplicate: bigint; c_overridden: bigint;
  progress: Record<string, unknown> | null;
  ts: string;
}

/** 0083: an upload staged in the background, as imp_upload_json answers it to its uploader (never the parsed rows). */
interface UploadJson {
  upload_id: string; kind: 'single' | 'master' | 'legacy'; state: 'running' | 'done' | 'failed'; template_id: string; template_version: number; file_template_version: number | null;
  file_name: string; mode: string; task_id: string | null; historical_load: boolean; register_key: string | null; stream: string | null; entity: string | null;
  uploaded_by: string; uploaded_at: string; group_id: string | null; warnings: UploadWarning[]; batches: { id: string; sheet: string; kind: string; ref: string; template_id: string }[];
  skipped: { sheet: string; kind: string; ref: string; reason?: string; detail?: string }[]; error: { code: string | null; reason: string | null; detail: string | null } | null;
  progress: Record<string, unknown>;
}

/** The answer of imp_async_start (migration 0074): queued = the batch is processed in the background (202, status processing). */
interface AsyncStart {
  queued: boolean;
  job?: { job_id: string } & Record<string, unknown>;
}

interface Outcome {
  submitted?: number;
  saved?: number;
  decided?: number;
  approved?: number;
  rejected?: number;
  incomplete?: number;
  held: { row_id: string; row_no: number; key: string | null; reason: string; record_id?: string | null }[];
  failed: { row_id: string; row_no: number; key: string | null; code: string; message?: string }[];
}

interface ParsedRow {
  row_no: number;
  sheet: string;
  site_code?: string;
  record_type?: string;
  record_id?: string;
  data: Record<string, unknown>;
  custom: Record<string, unknown>;
  pre_errors: { column: string; field: string; code: string; message: string }[];
}

interface ParsedStreamRow {
  row_no: number;
  sheet: string;
  site_code?: string;
  cells: Record<string, unknown>;
  pre_errors: { column: string; field: string; code: string; message: string }[];
}

/** A note about a whole upload (never blocking): a column or sheet Workspace does not read, a part that was skipped. */
export interface UploadWarning {
  code: 'column_not_owned' | 'extra_column' | 'unknown_sheet' | 'part_skipped';
  sheet?: string;
  column?: string;
  count?: number;
  message: string;
}

const OWNER_TEXT: Record<string, string> = {
  calc: 'calculated by Workspace', identity: 'owned by the RF & Design register', scope: 'owned by the site scope (Change Control)', baseline: 'owned by the Baseline',
  dismantle: 'owned by the Dismantle register (TPL-DISMANTLE)', issues: 'owned by the Issue Log (TPL-ISSUES)', row: 'a row number',
};

const unitSeparator = String.fromCharCode(0x1f);

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0']);

interface ErrorReportRow {
  sheet: string; row_no: number; row_key: string | null; site_code: string | null; record_type: string | null; task_code: string | null;
  payload: { data?: Record<string, unknown>; custom?: Record<string, unknown> } | null; errors: { code?: string; column?: string; message?: string }[] | null;
}

@Injectable()
export class ImportService extends DoorService {
  /** 0640: the alternative names of the columns of a register, by column code (empty when none has any). */
  private async aliasesOf(registerKey: string): Promise<Map<string, string[]>> {
    const rows = await this.db.tx.$queryRaw<{ code: string; import_aliases: string[] }[]>`SELECT code, import_aliases FROM register_fields WHERE register_key = ${registerKey} AND cardinality(import_aliases) > 0`;
    return new Map(rows.map((r) => [r.code, r.import_aliases]));
  }

  constructor(
    db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly syslog: SyslogService,
    private readonly templates: TemplatesService,
    private readonly view: TaskViewService,
    private readonly documents: DocumentsService,
    private readonly jobs: ImportJobsService,
  ) {
    super(db);
  }

  // ------------------------------------------------------------------ upload
  private async reject(auth: AuthContext, requestId: string | undefined, reason: RejectReason, detail: string, ctx: Record<string, unknown>): Promise<never> {
    const audit = excelAuditContext('rejected', { reason, detail, ...ctx });
    if (audit) await this.syslog.write('warn', `template upload rejected: ${reason}`, audit, auth.user.id, requestId, 'template-check');
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason }, commit: true });
  }

  async upload(auth: AuthContext, file: UploadedFile | undefined, rawBody: unknown, requestId: string | undefined): Promise<Record<string, unknown>> {
    // the right to import comes first: who may not import learns nothing about templates
    await authorizeExcelSurface(this.access, auth, 'templates-import');
    const body = this.parseBody(uploadBody, rawBody ?? {});
    if (body.historical_load_reason !== undefined) await this.requireHistoricalAdmin(auth);
    if (!file || file.size === 0) throw this.problems.validation([{ path: '/file', code: 'required', message: 'Send the filled template as the form field "file".' }]);
    const ctx: Record<string, unknown> = { file_name: file.originalname.slice(0, 200), size: file.size, sha256: sha256Hex(file.buffer) };

    // One import runner (10900): the shared workbook opening — gate, then guard/rewrite/extraction
    // inside the isolated reader (item 6) — with this importer's own refusal door and log line.
    const wb = await openWorkbook(file, (code, detail, extra) =>
      this.reject(auth, requestId, code as RejectReason, detail, { ...ctx, ...(extra ?? {}) }), {
      guardFallback: 'The file is not accepted.',
      gate: { userId: auth.user.id, source: 'template-import' },
      onGateVerdict: (v) => { ctx.scan_status = v.scan_status; },
      unreadableWith: (error) => ({ detail: error.detail ?? 'The file could not be read as a spreadsheet workbook.', ctx: { load_error: error.logged ?? error.message } }),
    });

    // 1. the hidden sheet
    const tplSheet = wb.worksheets.find((w) => w.name === TPL_SHEET);
    if (!tplSheet) return this.reject(auth, requestId, 'tpl_missing', 'This file is not an approved Workspace template: the hidden _tpl sheet is missing. Download the template from Workspace.', ctx);
    const kv = new Map<string, string>();
    tplSheet.eachRow((row) => {
      const k = this.text(row.getCell(1));
      if (k) kv.set(k, this.text(row.getCell(2)) ?? '');
    });
    // Item 4: the signed identity is verified below, after the specific refusals (old or renamed
    // template, wrong template, changed header) so each file keeps its exact reason, and always
    // before a single row is staged.
    const templateId = kv.get('template_id') ?? '';
    const versionText = kv.get('version') ?? '';
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId) || !/^[0-9]{1,6}$/.test(versionText)) {
      return this.reject(auth, requestId, 'tpl_invalid', 'The _tpl sheet of this file is not valid.', { ...ctx, template_id: templateId.slice(0, 60), version: versionText.slice(0, 12) });
    }
    const version = Number(versionText);
    Object.assign(ctx, { template_id: templateId, version });

    // 2. known and active template, current version
    const current = await this.templates.current(templateId);
    if (!current) {
      // 0156: a file made before the IDs followed the section names carries the old ID: it is an outdated version, and the answer names the new template
      const renamed = await this.templates.byPreviousId(templateId);
      if (renamed) {
        return this.reject(auth, requestId, 'outdated_version',
          `This file was made from the template ${templateId}, which is now ${renamed.template_id} (${renamed.name}). Download ${renamed.template_id} again and fill it.`,
          { ...ctx, renamed_to: renamed.template_id, current_version: renamed.current_version });
      }
    }
    if (!current || !current.is_active) return this.reject(auth, requestId, 'template_unknown_or_inactive', `The template ${templateId} does not exist or is no longer in use.`, ctx);
    const issued = await this.templates.version(templateId, version);
    if (!issued) return this.reject(auth, requestId, 'tpl_invalid', `This file names version ${version} of ${templateId}, which was never issued.`, ctx);
    let older: TplCompat | null = null;
    if (!issued.is_current) {
      // D112: an older version is accepted when only non-input columns changed since; any change of a typed column refuses it with the list
      const compat = await this.templates.compat(templateId, version);
      if (!compat || !compat.compatible) {
        const changed = (compat?.input_changes ?? []).slice(0, 8).map((c) => `${c.header ?? c.key} (${c.change})`).join(', ');
        return this.reject(auth, requestId, 'outdated_version',
          `This file was made from version ${version} of ${templateId}; the current version is ${current.current_version}${changed ? `, and typed columns changed between them: ${changed}${(compat?.input_changes.length ?? 0) > 8 ? ' ...' : ''}` : ''}. Download the template again.`,
          { ...ctx, current_version: current.current_version, input_changes: compat?.input_changes ?? [] });
      }
      older = compat;
    }
    // 3. the template the user selected
    if (body.template_id && body.template_id !== templateId) {
      return this.reject(auth, requestId, 'wrong_template', `This file is the template ${templateId}, but ${body.template_id} was selected.`, { ...ctx, selected: body.template_id });
    }
    if (current.kind === 'master') {
      if (body.task_id) return this.reject(auth, requestId, 'wrong_template', 'TPL-MASTER has no per-task upload: upload the stream template of the task.', ctx);
      if (body.historical_load_reason !== undefined) {
        throw this.problems.validation([{ path: '/historical_load_reason', code: 'invalid', message: 'Accepting without documents is for the Site Register stream templates and the Master import of the System Admin, not for a TPL-MASTER file.' }]);
      }
      return this.uploadMaster(auth, requestId, ctx, wb, kv, issued as unknown as { columns: unknown; header_checksum: string }, templateId, version, file.originalname, body.mode ?? 'submit');
    }
    // 4. the header row
    const ws = wb.getWorksheet(kv.get('data_sheet') || DATA_SHEET) ?? wb.getWorksheet(DATA_SHEET);
    const cols = issued.columns;
    if (!ws) return this.reject(auth, requestId, 'checksum_mismatch', 'The Data sheet is missing.', ctx);
    const headers: string[] = [];
    for (let i = 1; i <= cols.length; i++) headers.push((this.text(ws.getRow(1).getCell(i)) ?? '').trim());
    let extra = false;
    for (let i = cols.length + 1; i <= Math.max(ws.getRow(1).cellCount, cols.length + 1); i++) if (this.text(ws.getRow(1).getCell(i))) extra = true;
    const sum = sha256Hex(headers.join(unitSeparator));
    const claimed = kv.get('header_checksum');
    // 0640: a header that is an alternative name of its column is that column (the labels were not changed, only the way a person wrote them)
    const viaAlias = !extra && sum !== issued.header_checksum && (claimed === undefined || claimed === issued.header_checksum) && current.kind === 'register' && !!current.register_key
      && headersMatchWithAliases(cols, headers, await this.aliasesOf(current.register_key));
    if (!viaAlias && (extra || sum !== issued.header_checksum || (claimed !== undefined && claimed !== issued.header_checksum))) {
      return this.reject(auth, requestId, 'checksum_mismatch', 'The header row of the file was changed. Use the template as it was issued, without adding, moving or renaming columns.', ctx);
    }

    await this.verifyIdentity(auth, requestId, ctx, kv, wb);

    // 5. the rows (values only; a formula is refused)
    const max = importMaxRows();
    const rows: (ParsedRow | ParsedStreamRow)[] = [];
    let tooMany = false;
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n === 1 || tooMany) return;
      const parsed = current.kind === 'stream' ? this.parseStreamRow(row, n, cols, ws.name, (i) => i + 1) : this.parseRow(row, n, cols);
      if (!parsed) return;
      if (rows.length >= max) { tooMany = true; return; }
      rows.push(parsed);
    });
    if (tooMany) return this.reject(auth, requestId, 'size_or_rows_exceeded', `The file has more than ${max} rows. Split it.`, { ...ctx, max_rows: max });
    if (rows.length === 0) throw this.problems.validation([{ path: '/file', code: 'empty', message: 'The file has no data rows.' }]);
    // a column removed since the file was made is ignored (the summary of the batch says so); a new column stays empty
    for (const r of older?.removed_columns ?? []) for (const x of rows) { delete (x as ParsedRow).data?.[r.key]; delete (x as ParsedRow).custom?.[r.key]; }
    if (current.kind !== 'stream') await this.resolveMembers(rows as ParsedRow[], cols);
    if (current.kind !== 'stream') await this.resolveLinks(rows as ParsedRow[], cols);

    // 0083: a file with more data rows than imports.async_rows is staged in the background (the checks above and those of the staging before its rows run now)
    if (rows.length > (await this.asyncRows())) {
      return this.startUpload(auth, requestId, ctx, {
        templateId, version, checksum: issued.header_checksum, kind: 'single', fileName: file.originalname, sha: String(ctx.sha256), taskId: body.task_id ?? null,
        mode: body.mode ?? 'submit', hwReason: body.historical_load_reason ?? null, parts: rows, warnings: [], fileRows: rows.length,
      });
    }

    // 6. staging in the database, which decides every row again
    const payload = JSON.stringify(rows);
    const id = await this.stage(auth, requestId, ctx, templateId, version, issued.header_checksum, file.originalname, String(ctx.sha256), body.task_id ?? null, payload, body.mode ?? 'submit', body.historical_load_reason ?? null);
    return this.getBatch(auth, id);
  }

  /** Item 4: verify the signed identity (template/project scope/source/version/sheet set). */
  private async verifyIdentity(auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, kv: Map<string, string>, wb: ExcelWorkbook): Promise<void> {
    const identity = await verifyTemplateIdentityRouted(kv, wb.worksheets.map((w) => w.name));
    if (identity.status === 'invalid' || identity.status === 'missing') {
      await this.reject(auth, requestId, 'identity_signature_invalid', identity.detail, { ...ctx, identity_status: identity.status, identity_key_id: identity.key_id ?? null });
    }
    Object.assign(ctx, { identity_status: identity.status });
  }

  /** Q462: marking a batch is for a System Admin (never a delegate) with a fresh step-up; the database checks both again at the write. */
  private async requireHistoricalAdmin(auth: AuthContext): Promise<void> {
    const a = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT coalesce(app_actor_is_system_admin(), false) AS ok`;
    if (!a[0]?.ok) throw this.problems.forbidden('action_forbidden', 'Only a System Admin can accept a batch without documents (historical load).');
    await this.stepUp.require(auth);
  }

  /** Savepoint around a staging call: a refusal of the database (version, headers, rights) is logged and answered as template_rejected. */
  private async guarded<T>(auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT imp_stage`;
    try {
      const r = await run();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT imp_stage`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = this.mapError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT imp_stage`;
      if (p.code === 'template_rejected') {
        const reason = String((p.opts.extra as { reason?: string } | undefined)?.reason ?? 'template_unknown_or_inactive');
        return this.reject(auth, requestId, reason as RejectReason, p.opts.detail ?? 'The file is not accepted.', ctx);
      }
      throw p;
    }
  }

  private async stage(auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, templateId: string, version: number, checksum: string, fileName: string, sha: string, taskId: string | null, payload: string, mode: string, historicalReason: string | null = null): Promise<string> {
    const id = await this.guarded(auth, requestId, ctx, async () => {
      const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(historicalReason === null
        ? Prisma.sql`SELECT imp_stage_batch(${templateId}::text, ${version}::int, ${checksum}::text, ${fileName}::text, ${sha}::text, ${taskId}::uuid, ${payload}::jsonb, ${mode}::text)::text AS id`
        : Prisma.sql`SELECT imp_stage_batch(${templateId}::text, ${version}::int, ${checksum}::text, ${fileName}::text, ${sha}::text, ${taskId}::uuid, ${payload}::jsonb, ${mode}::text,
            ${JSON.stringify({ reason: historicalReason })}::jsonb)::text AS id`);
      if (!r[0]) throw new ProblemException(500, 'internal_error', {});
      return r[0].id;
    });
    if (!id) throw this.problems.validation([{ path: '/file', code: 'empty', message: 'No cell of the file can be entered: the values are in columns Workspace does not read.' }]);
    return id;
  }

  private asyncRows(): Promise<number> {
    return uploadAsyncRows(this.db);
  }

  /**
   * 0083: records the background staging of an upload. imp_upload_start runs every check the staging makes before its rows (a refusal is answered and
   * logged as today) and stores the parsed rows where only the staging functions can read them; the run starts once the request has committed.
   */
  private async startUpload(auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, u: {
    templateId: string; version: number; checksum: string | null; kind: 'single' | 'master'; fileName: string; sha: string; taskId: string | null; mode: string;
    hwReason: string | null; parts: unknown[]; warnings: UploadWarning[]; fileRows: number;
  }): Promise<Record<string, unknown>> {
    const until = await this.stepUp.validUntil(auth);
    const out = await this.guarded(auth, requestId, ctx, async () => {
      const r = await this.db.tx.$queryRaw<{ r: UploadJson | null }[]>(Prisma.sql`
        SELECT imp_upload_start(${u.templateId}::text, ${u.version}::int, ${u.checksum}::text, ${u.kind}::text, ${u.fileName.slice(0, 200)}::text, ${u.sha}::text, ${u.taskId}::uuid,
          ${u.mode}::text, ${u.hwReason}::text, ${JSON.stringify(u.parts)}::jsonb, ${JSON.stringify(u.warnings)}::jsonb, ${u.fileRows}::int, ${until}::timestamptz) AS r`);
      const x = r[0]?.r;
      if (!x) throw new ProblemException(500, 'internal_error', {});
      return x;
    });
    this.jobs.kick(out.upload_id);
    return this.uploadDto(out);
  }

  /** 0083: the upload of the caller (null when it is not one, or not the caller's). */
  private async uploadOf(id: string): Promise<UploadJson | null> {
    if (!this.isUuid(id)) return null;
    const r = await this.db.tx.$queryRaw<{ r: UploadJson | null }[]>(Prisma.sql`SELECT imp_upload_json(${id}::uuid) AS r`);
    return r[0]?.r ?? null;
  }

  private partWarnings(u: Pick<UploadJson, 'warnings' | 'skipped'>): UploadWarning[] {
    return [...(u.warnings ?? []), ...(u.skipped ?? []).map((sk) => ({
      code: 'part_skipped' as const, sheet: sk.sheet, message: `${sk.sheet}${sk.kind === 'stream' ? ` (${sk.ref})` : ''} was not staged: ${sk.detail ?? sk.reason ?? 'refused'}`,
    }))];
  }

  /**
   * 0083: an upload while it is staged (status `parsing`, its progress) or when it failed (status `failed`, its error), in the shape of a batch so the batch page
   * can show it. Its id is the upload's; once staged, the same id answers the batch(es) the file produced (getBatchOrUpload).
   */
  private async uploadDto(u: UploadJson): Promise<Record<string, unknown>> {
    const refs = await this.view.userRefs([u.uploaded_by]);
    return {
      id: u.upload_id, upload_id: u.upload_id, template_id: u.template_id, template_version: u.template_version, source: u.kind === 'master' ? 'master_template' : 'template',
      file_name: u.file_name, status: u.state === 'failed' ? 'failed' : 'parsing', current_level: 1, levels_required: 2,
      counts: { create: 0, update: 0, unchanged: 0, error: 0, pending: 0, approved: 0, rejected: 0, held: 0, saved: 0 },
      mode: u.mode, file_template_version: u.file_template_version, historical_load: null, job_id: null, progress: u.progress,
      task_id: u.task_id, site_id: null, register_key: u.register_key, entity: u.entity, stream: u.stream, group_id: u.group_id, part_sheet: null, note: null, import_notes: [],
      uploaded_at: u.uploaded_at, version: 0, uploaded_by: refs.get(u.uploaded_by) ?? { id: u.uploaded_by },
      upload: { id: u.upload_id, kind: u.kind, state: u.state, batch_ids: u.batches.map((b) => b.id), error: u.error },
      warnings: this.partWarnings(u),
    };
  }

  /**
   * GET /import-batches/{id}: a batch, or (0083) an upload of the caller. A staged upload answers what the synchronous upload answered: the batch it produced,
   * or for a Master file the first part with `group_id`, `parts` and `warnings`; `upload_id` names the upload.
   */
  async getBatchOrUpload(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    try {
      return await this.getBatch(auth, id);
    } catch (e) {
      if (!(e instanceof ProblemException) || e.getStatus() !== 404) throw e;
      const u = await this.uploadOf(id);
      if (!u) throw e;
      if (u.state !== 'done' || u.batches.length === 0) return this.uploadDto(u);
      const dtos: Record<string, unknown>[] = [];
      for (const b of u.batches) {
        try { dtos.push(await this.getBatch(auth, b.id)); } catch { /* a part the caller can no longer see */ }
      }
      if (dtos.length === 0) return this.uploadDto(u);
      const first = dtos[0] as Record<string, unknown>;
      return u.kind === 'master'
        ? { ...first, upload_id: u.upload_id, group_id: u.group_id, parts: dtos, warnings: this.partWarnings(u) }
        : { ...first, upload_id: u.upload_id };
    }
  }

  /**
   * TPL-MASTER: every sheet of the file is a part (the Master sheet, or the sheet of a register). The columns are found by their header, so a column added to the
   * file does not break the upload: it is ignored with a warning, as is a sheet Workspace does not know and every value in a column Workspace does not own. A sheet that
   * lacks an issued header is refused. The database then splits the Master sheet into one batch per stream, stages each register sheet as the register's own
   * template, and answers one batch per part (they share `group_id`).
   */
  private async uploadMaster(
    auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, wb: ExcelWorkbook, kv: Map<string, string>,
    issued: { columns: unknown; header_checksum: string }, templateId: string, version: number, fileName: string, mode: string,
  ): Promise<Record<string, unknown>> {
    const parts = issued.columns as TplPart[];
    const claimed = kv.get('header_checksum');
    if (claimed !== undefined && claimed !== issued.header_checksum) {
      return this.reject(auth, requestId, 'checksum_mismatch', 'The header rows of the file were changed. Use the template as it was issued.', ctx);
    }
    const max = importMaxRows();
    const warnings: UploadWarning[] = [];
    const staged: { sheet: string; header_checksum: string; rows: unknown[] }[] = [];
    const helper = new Set([TPL_SHEET, LISTS_SHEET, 'Instructions', 'Columns', 'Structure']);
    for (const ws of wb.worksheets) {
      if (helper.has(ws.name)) continue;
      const part = parts.find((p) => p.sheet === ws.name);
      if (!part) {
        warnings.push({ code: 'unknown_sheet', sheet: ws.name, message: `The sheet "${ws.name}" is not part of ${templateId}: it is ignored.` });
        continue;
      }
      const head = ws.getRow(1);
      const byName = new Map<string, number>();
      for (let i = 1; i <= head.cellCount; i++) {
        const h = (this.text(head.getCell(i)) ?? '').trim();
        if (h && !byName.has(h)) byName.set(h, i);
      }
      const missing = part.columns.filter((c) => !byName.has(c.header)).map((c) => c.header);
      if (missing.length > 0) {
        return this.reject(auth, requestId, 'checksum_mismatch',
          `The sheet "${ws.name}" lacks the column(s) ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' ...' : ''}. Use the template as it was issued.`, { ...ctx, sheet: ws.name });
      }
      const known = new Set(part.columns.map((c) => c.header));
      for (const h of byName.keys()) {
        if (!known.has(h)) warnings.push({ code: 'extra_column', sheet: ws.name, column: h, message: `The column "${h}" is not owned by Workspace: it is ignored.` });
      }
      const colAt = (i: number): number | undefined => byName.get((part.columns[i] as TplColumn).header);
      const ignored = new Map<string, number>();
      const rows: unknown[] = [];
      let tooMany = false;
      ws.eachRow({ includeEmpty: false }, (row, n) => {
        if (n === 1 || tooMany) return;
        const parsed = part.kind === 'master'
          ? this.parseStreamRow(row, n, part.columns, ws.name, colAt, { ignored, prefilled: MASTER_INFO_PREFILLED, countDerived: kv.get('prefilled') !== 'yes' })
          : this.parseRow(row, n, part.columns, colAt, ws.name);
        if (!parsed) return;
        if (rows.length >= max) { tooMany = true; return; }
        rows.push(parsed);
      });
      if (tooMany) return this.reject(auth, requestId, 'size_or_rows_exceeded', `The sheet "${ws.name}" has more than ${max} rows. Split it.`, { ...ctx, max_rows: max, sheet: ws.name });
      for (const [h, count] of ignored) {
        const col = part.columns.find((c) => c.header === h);
        warnings.push({ code: 'column_not_owned', sheet: ws.name, column: h, count, message: `The column "${h}" is ${OWNER_TEXT[col?.owner ?? 'calc'] ?? 'not owned by Workspace'}: ${count} value(s) ignored.` });
      }
      if (rows.length > 0) staged.push({ sheet: ws.name, header_checksum: sha256Hex(part.columns.map((c) => c.header).join(unitSeparator)), rows });
    }
    await this.verifyIdentity(auth, requestId, ctx, kv, wb);
    if (staged.length === 0) throw this.problems.validation([{ path: '/file', code: 'empty', message: 'The file has no data rows.' }]);

    // 0083: a Master file with more data rows (all its sheets) than imports.async_rows is staged in the background, one part per transaction
    const fileRows = staged.reduce((n, p) => n + p.rows.length, 0);
    if (fileRows > (await this.asyncRows())) {
      return this.startUpload(auth, requestId, ctx, {
        templateId, version, checksum: null, kind: 'master', fileName, sha: String(ctx.sha256), taskId: null, mode, hwReason: null, parts: staged, warnings, fileRows,
      });
    }

    const payload = JSON.stringify(staged);
    const result = await this.guarded(auth, requestId, ctx, async () => {
      const r = await this.db.tx.$queryRaw<{ r: { group_id: string; batches: { id: string }[]; skipped: { sheet: string; kind: string; ref: string; reason?: string; detail?: string }[] } }[]>(Prisma.sql`
        SELECT imp_stage_master(${templateId}::text, ${version}::int, ${fileName}::text, ${String(ctx.sha256)}::text, ${payload}::jsonb, ${mode}::text) AS r`);
      const out = r[0]?.r;
      if (!out) throw new ProblemException(500, 'internal_error', {});
      return out;
    });
    for (const sk of result.skipped) {
      warnings.push({ code: 'part_skipped', sheet: sk.sheet, message: `${sk.sheet}${sk.kind === 'stream' ? ` (${sk.ref})` : ''} was not staged: ${sk.detail ?? sk.reason ?? 'refused'}` });
    }
    if (result.batches.length === 0) {
      throw this.problems.validation([{ path: '/file', code: 'empty', message: 'No cell of the file can be entered: the values are in columns Workspace does not read.' }]);
    }
    const dtos: Record<string, unknown>[] = [];
    for (const b of result.batches) dtos.push(await this.getBatch(auth, b.id));
    return { ...(dtos[0] as Record<string, unknown>), group_id: result.group_id, parts: dtos, warnings };
  }

  private readCell(cell: ExcelCell): { kind: 'empty' } | { kind: 'formula' } | { kind: 'error' } | { kind: 'value'; val: unknown } {
    const v = cell.value;
    if (v === null || v === undefined) return { kind: 'empty' };
    let val: unknown = v;
    if (typeof v === 'object' && !(v instanceof Date)) {
      const o = v as { formula?: unknown; sharedFormula?: unknown; error?: unknown; text?: unknown; richText?: { text: string }[] };
      if (o.formula !== undefined || o.sharedFormula !== undefined) return { kind: 'formula' };
      if (o.error !== undefined) return { kind: 'error' };
      if (Array.isArray(o.richText)) val = o.richText.map((x) => x.text).join('');
      else if (typeof o.text === 'string') val = o.text;
      else return { kind: 'empty' };
    }
    if (typeof val === 'string') {
      // control characters (other than tab, line feed and carriage return) are never part of a value
      // eslint-disable-next-line no-control-regex -- control characters are the point of this check
      val = val.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
      if (val === '') return { kind: 'empty' };
      if ((val as string).startsWith('=')) return { kind: 'formula' };
    }
    return { kind: 'value', val };
  }

  /**
   * One row of a stream template or of the Master sheet: the Site ID and the cells of the task columns, keyed by column code. A grey task column is sent too (the
   * database compares it with what Workspace holds and reports a difference, never reads it); a grey info column is only counted for the warning of the upload.
   */
  private parseStreamRow(
    row: ExcelRow, n: number, cols: TplColumn[], sheet: string, colAt: (i: number) => number | undefined,
    notes?: { ignored: Map<string, number>; prefilled: Set<string>; countDerived?: boolean },
  ): ParsedStreamRow | null {
    const out: ParsedStreamRow = { row_no: n, sheet, cells: {}, pre_errors: [] };
    let any = false;
    cols.forEach((c, i) => {
      const at = colAt(i);
      if (at === undefined) return;
      const r = this.readCell(row.getCell(at));
      if (r.kind === 'empty') return;
      if (c.kind === 'site') {
        if (r.kind === 'value') { out.site_code = String(r.val instanceof Date ? r.val.toISOString() : r.val).trim(); any = true; }
        return;
      }
      if (c.kind === 'info') {
        if (r.kind === 'value' && notes && !notes.prefilled.has(c.code) && !STREAM_INFO_PREFILLED.has(c.code)) notes.ignored.set(c.header, (notes.ignored.get(c.header) ?? 0) + 1);
        return;
      }
      if (c.kind !== 'task') return;
      if (c.derived) {
        if (r.kind === 'value') {
          out.cells[c.code] = this.typed(c, r.val);
          // a file that was not pre-filled has nothing typed in a grey column that Workspace put there: the value is the user's, and it is ignored
          if (notes?.countDerived) notes.ignored.set(c.header, (notes.ignored.get(c.header) ?? 0) + 1);
        }
        return;
      }
      any = true;
      if (r.kind === 'formula') { out.pre_errors.push({ column: c.header, field: c.code, code: 'formula_not_allowed', message: 'Cells must hold values, not formulas.' }); return; }
      if (r.kind === 'error') { out.pre_errors.push({ column: c.header, field: c.code, code: 'cell_error', message: 'The cell holds an error value.' }); return; }
      out.cells[c.code] = this.typed(c, r.val);
    });
    return any ? out : null;
  }

  private text(cell: ExcelCell): string | null {
    const v = cell.value;
    if (v === null || v === undefined) return null;
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') {
      const o = v as { text?: unknown; richText?: { text: string }[]; result?: unknown; formula?: unknown };
      if (o.formula !== undefined) return null;
      if (Array.isArray(o.richText)) return o.richText.map((x) => x.text).join('');
      if (typeof o.text === 'string') return o.text;
    }
    return null;
  }

  /** One data row. Blank cells are left out; a formula, an error value or text that starts with "=" is a cell error. A row with no values is skipped. */
  private parseRow(row: ExcelRow, n: number, cols: TplColumn[], colAt: (i: number) => number | undefined = (i) => i + 1, sheet = DATA_SHEET): ParsedRow | null {
    const out: ParsedRow = { row_no: n, sheet, data: {}, custom: {}, pre_errors: [] };
    let any = false;
    const fail = (c: TplColumn, code: string, message: string) => out.pre_errors.push({ column: c.header, field: c.code, code, message });
    cols.forEach((c, i) => {
      const at = colAt(i);
      if (at === undefined) return;
      const cell = row.getCell(at);
      const v = cell.value;
      if (v === null || v === undefined) return;
      if (c.derived) return; // grey columns are never read
      let val: unknown;
      if (typeof v === 'object' && !(v instanceof Date)) {
        const o = v as { formula?: unknown; sharedFormula?: unknown; error?: unknown; text?: unknown; richText?: { text: string }[]; hyperlink?: unknown };
        if (o.formula !== undefined || o.sharedFormula !== undefined) { fail(c, 'formula_not_allowed', 'Cells must hold values, not formulas.'); any = true; return; }
        if (o.error !== undefined) { fail(c, 'cell_error', 'The cell holds an error value.'); any = true; return; }
        if (Array.isArray(o.richText)) val = o.richText.map((x) => x.text).join('');
        else if (typeof o.text === 'string') val = o.text;
        else return;
      } else val = v;
      if (typeof val === 'string') {
        // control characters (other than tab, line feed and carriage return) are never part of a value
        // eslint-disable-next-line no-control-regex -- control characters are the point of this check
        val = val.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
        if (val === '') return;
        if ((val as string).startsWith('=')) { fail(c, 'formula_not_allowed', 'Text that starts with "=" is not accepted.'); any = true; return; }
      }
      any = true;
      if (c.kind === 'site') { out.site_code = String(val instanceof Date ? val.toISOString() : val).trim(); return; }
      if (c.kind === 'record_type') { out.record_type = String(val).trim(); return; }
      if (c.kind === 'record_id') { out.record_id = String(val).trim(); return; }
      const target = c.kind === 'custom' ? out.custom : out.data;
      target[c.code] = this.typed(c, val);
    });
    return any ? out : null;
  }

  /**
   * Q519: the field assignment "members" cell is text, "1234:supervisor:lead; 5678:executor" (employee ID or e-mail : role : optional "lead").
   * LNK-20 (migration 4580): a link custom field is written by what people know: a Site ID, "SITE-ID:TASK-CODE", or the record number of the field's register
   * (`validation.number_field`); an id is accepted as it is. Resolved with the uploader's row security, so a person cannot link what they cannot see.
   * An unknown or ambiguous value is a row error ("link_not_found"); nothing is guessed.
   */
  private async resolveLinks(rows: ParsedRow[], cols: TplColumn[]): Promise<void> {
    const codes = cols.filter((c) => c.kind === 'custom').map((c) => c.code);
    if (codes.length === 0) return;
    const defs = await this.db.tx.$queryRaw<{ code: string; target: string | null; register_key: string | null; number_field: string | null }[]>(Prisma.sql`
      SELECT code, validation ->> 'link_target' AS target, validation ->> 'register_key' AS register_key, validation ->> 'number_field' AS number_field
        FROM field_definitions WHERE data_type::text = 'link' AND is_active AND code = ANY(${codes}::text[]) ORDER BY entity_type::text`);
    if (defs.length === 0) return;
    const byCode = new Map(defs.map((d) => [d.code, d] as const));
    const cache = new Map<string, string | null>();
    for (const r of rows) {
      for (const [code, d] of byCode) {
        const v = r.custom[code];
        if (typeof v !== 'string' || !d.target) continue;
        const key = `${code}\u0000${v}`;
        if (!cache.has(key)) {
          const found = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT custom_link_resolve(${d.target}::text, ${d.register_key}::text, ${d.number_field}::text, ${v}::text) AS id`);
          cache.set(key, found[0]?.id ?? null);
        }
        const id = cache.get(key);
        if (id) r.custom[code] = id;
        else r.pre_errors.push({ column: cols.find((c) => c.code === code)?.header ?? code, field: code, code: 'link_not_found', message: `No single ${d.target} matches "${v}".` });
      }
    }
  }

  /**
   * Q519: the Procurement "members" cell is text, "1234:supervisor:lead; 5678:executor" (employee ID or e-mail : role : optional "lead").
   * It becomes the member rows (user ids); the role and the one-lead rule are checked by the database like any manual entry.
   */
  private async resolveMembers(rows: ParsedRow[], cols: TplColumn[]): Promise<void> {
    const header = cols.find((c) => c.code === 'members')?.header ?? 'members';
    const todo = rows.filter((r) => typeof r.data.members === 'string');
    if (todo.length === 0) return;
    const parsed = new Map<ParsedRow, string[][]>();
    const keys = new Set<string>();
    for (const r of todo) {
      const parts = (r.data.members as string).split(/[;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => x.split(':').map((y) => y.trim()));
      const bad = parts.find((p) => p.length < 2 || p.length > 3 || !p[0] || !p[1] || (p[2] !== undefined && p[2].toLowerCase() !== 'lead'));
      if (bad) { r.pre_errors.push({ column: header, field: 'members', code: 'invalid', message: `Write each member as "employee ID:role" or "employee ID:role:lead", separated by ";" (got "${bad.join(':')}").` }); delete r.data.members; continue; }
      parts.forEach((p) => keys.add(p[0]!.toLowerCase()));
      parsed.set(r, parts);
    }
    const users = keys.size ? await this.db.tx.$queryRaw<{ id: string; employee_id: string | null; email: string }[]>(Prisma.sql`
      SELECT id::text AS id, btrim(employee_id) AS employee_id, lower(email) AS email FROM users WHERE deleted_at IS NULL AND (btrim(employee_id) = ANY(${[...keys]}::text[]) OR lower(email) = ANY(${[...keys]}::text[]))`) : [];
    for (const [r, parts] of parsed) {
      const list: Record<string, unknown>[] = [];
      parts.forEach((p, i) => {
        const hit = users.filter((u) => u.employee_id === p[0] || u.email === p[0]!.toLowerCase());
        if (hit.length !== 1) r.pre_errors.push({ column: header, field: `members/${i}/user_id`, code: 'unknown_user', message: `Unknown employee ID "${p[0]}": type the 4-digit employee ID of an existing user.` });
        else list.push({ user_id: hit[0]!.id, member_role: p[1], ...(p[2] ? { is_lead: true } : {}) });
      });
      r.data.members = list;
    }
  }

  private typed(c: TplColumn, v: unknown): unknown {
    if (c.type === 'date') {
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? String(v) : v.toISOString().slice(0, 10);
      if (typeof v === 'number' && v > 0 && v < 100000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
      return String(v);
    }
    if (c.type === 'yes_no') {
      if (typeof v === 'boolean') return v;
      const w = String(v).trim().toLowerCase();
      return TRUE_WORDS.has(w) ? true : FALSE_WORDS.has(w) ? false : String(v);
    }
    if (c.type === 'number') return typeof v === 'number' ? v : String(v).trim();
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return typeof v === 'string' ? v : String(v);
  }

  // ------------------------------------------------------------------ reads
  /** Registers whose batches the caller may see: view on the register's module (the uploader always sees their own). */
  private async viewableRegisters(): Promise<string[]> {
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(Prisma.sql`SELECT register_key, module_key FROM register_definitions WHERE is_active AND enabled`);
    const out: string[] = [];
    for (const d of defs) {
      const regs = await this.access.regions(d.module_key, 'view');
      if (regs === null || regs.length > 0) out.push(d.register_key);
    }
    return out;
  }

  /**
   * The batches matching `where`, then (0114) their status and counts from imp_batch_counts, computed only for the rows kept by `tail` (the page): the list
   * no longer counts the rows of every batch through v_import_rows before it sorts and cuts the page (P2028 after a big load, owner report 2026-11-16).
   */
  private batchSelect(where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Prisma.Sql {
    return Prisma.sql`
      SELECT p.*, (k.cnt ->> 'status') AS status,
        (k.cnt ->> 'c_create')::bigint AS c_create, (k.cnt ->> 'c_update')::bigint AS c_update, (k.cnt ->> 'c_unchanged')::bigint AS c_unchanged,
        (k.cnt ->> 'c_error')::bigint AS c_error, (k.cnt ->> 'c_pending')::bigint AS c_pending, (k.cnt ->> 'c_approved')::bigint AS c_approved,
        (k.cnt ->> 'c_rejected')::bigint AS c_rejected, (k.cnt ->> 'c_held')::bigint AS c_held, (k.cnt ->> 'c_saved')::bigint AS c_saved,
        (k.cnt ->> 'c_admin_approved')::bigint AS c_admin_approved, coalesce((k.cnt ->> 'c_duplicate')::bigint, 0) AS c_duplicate, coalesce((k.cnt ->> 'c_overridden')::bigint, 0) AS c_overridden, (k.cnt ->> 'c_incomplete')::bigint AS c_incomplete,
        imp_batch_job_json(p.id::uuid) AS progress
      FROM (
        SELECT b.id::text AS id, d.template_id, v.version AS template_version, b.source, b.file_name, b.uploaded_by::text AS uploaded_by, b.created_at,
          b.version, b.task_id::text AS task_id, b.site_id::text AS site_id, b.register_key, b.entity, b.stream_code, b.group_id::text AS group_id, b.part_sheet, b.note, coalesce(rd.module_key, CASE WHEN b.stream_code IS NOT NULL OR b.entity = 'site' THEN 'sites' END) AS module_key,
          b.mode, b.file_template_version, b.historical_load, b.historical_cutoff::text AS historical_cutoff, b.historical_reason, b.historical_marked_by::text AS historical_marked_by,
          b.historical_marked_at, b.import_notes,
          to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts
        FROM import_batches b
        JOIN template_versions v ON v.id = b.template_version_id
        JOIN template_definitions d ON d.id = v.template_def_id
        LEFT JOIN register_definitions rd ON rd.register_key = b.register_key
        WHERE ${where}
        ${tail}) p
      CROSS JOIN LATERAL (SELECT imp_batch_counts(p.id::uuid) AS cnt) k
      ORDER BY p.created_at DESC, p.id DESC`;
  }

  /** The summary of an older file (owner decision 2026-11-14): what was removed (ignored), what is new (empty) and what was renamed since the file was made. */
  private async olderTemplate(r: BatchRow): Promise<Record<string, unknown> | null> {
    if (r.file_template_version === null || r.file_template_version === undefined || r.file_template_version === r.template_version) return null;
    const c = await this.templates.compat(r.template_id, r.file_template_version);
    if (!c) return null;
    return { file_version: r.file_template_version, current_version: r.template_version, removed_columns: c.removed_columns ?? [], added_columns: c.added_columns ?? [], renamed_columns: c.renamed_columns ?? [] };
  }

  private async dtos(rows: BatchRow[]): Promise<Record<string, unknown>[]> {
    const olders = await Promise.all(rows.map((r) => this.olderTemplate(r)));
    const refs = await this.view.userRefs([...new Set([...rows.map((r) => r.uploaded_by), ...rows.flatMap((r) => (r.historical_marked_by ? [r.historical_marked_by] : []))])]);
    return rows.map((r, idx) => {
      const status = r.status;
      const dto: Record<string, unknown> = {
        id: r.id,
        template_id: r.template_id,
        template_version: r.template_version,
        source: r.source === 'upload' ? 'template' : r.source,
        file_name: r.file_name,
        status,
        current_level: status === 'validated' ? 1 : 2,
        levels_required: 2,
        counts: {
          create: Number(r.c_create), update: Number(r.c_update), unchanged: Number(r.c_unchanged), error: Number(r.c_error),
          pending: Number(r.c_pending), approved: Number(r.c_approved), rejected: Number(r.c_rejected), held: Number(r.c_held), saved: Number(r.c_saved),
          admin_approved: Number(r.c_admin_approved), incomplete: Number(r.c_incomplete), duplicate: Number(r.c_duplicate), overridden: Number(r.c_overridden),
        },
        mode: r.mode,
        file_template_version: r.file_template_version,
        older_template: olders[idx] ?? null,
        historical_load: r.historical_load
          ? { cutoff_date: r.historical_cutoff, reason: r.historical_reason, marked_by: r.historical_marked_by ? (refs.get(r.historical_marked_by) ?? { id: r.historical_marked_by }) : null, marked_at: r.historical_marked_at }
          : null,
        job_id: null,
        // 0074 / 0075: the background run of a big batch (null when the batch never had one); status is `processing` while it runs
        progress: r.progress ?? null,
        task_id: r.task_id,
        site_id: r.site_id,
        register_key: r.register_key,
        entity: r.entity,
        stream: r.stream_code,
        group_id: r.group_id,
        part_sheet: r.part_sheet,
        note: r.note,
        // 0144: informational notes of a Master staging (counts only): cells read as empty, placeholder rows skipped, rows routed, values derived
        import_notes: Array.isArray(r.import_notes) ? r.import_notes : [],
        uploaded_at: r.created_at,
        version: r.version,
      };
      const u: UserRefDto | undefined = refs.get(r.uploaded_by);
      if (u) dto.uploaded_by = u;
      return dto;
    });
  }

  private async visible(auth: AuthContext): Promise<Prisma.Sql> {
    const keys = await this.viewableRegisters();
    const siteRegs = await this.access.regions('sites', 'view');
    const sites = siteRegs === null || siteRegs.length > 0;
    return Prisma.sql`(b.uploaded_by = ${auth.user.id}::uuid OR b.register_key = ANY(${keys}::text[]) ${sites ? Prisma.sql`OR b.stream_code IS NOT NULL OR b.entity = 'site'` : Prisma.empty})`;
  }

  async getBatch(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    if (!this.isUuid(id)) throw this.problems.notFound();
    await this.access.requireModuleView(auth, 'templates');
    const rows = await this.db.tx.$queryRaw<BatchRow[]>(this.batchSelect(Prisma.sql`b.id = ${id}::uuid AND ${await this.visible(auth)}`));
    const row = rows[0];
    if (!row) throw this.problems.notFound('The batch does not exist or is not visible to you.');
    const [dto] = await this.dtos([row]);
    if (!dto) throw this.problems.notFound();
    return dto;
  }

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.access.requireModuleView(auth, 'templates');
    const { limit, cursor } = this.pageOf(q, 2);
    const status = this.param(q, 'status');
    if (status !== undefined && !BATCH_STATUSES.includes(status)) throw this.problems.validation([{ path: '/status', code: 'invalid', message: `status is one of ${BATCH_STATUSES.join(', ')}.` }]);
    const template = this.param(q, 'template_id');
    const conds: Prisma.Sql[] = [await this.visible(auth)];
    if (status !== undefined) conds.push(Prisma.sql`imp_status_of(b.id) = ${status}`);
    if (template !== undefined) conds.push(Prisma.sql`d.template_id = ${template}`);
    const reg = this.param(q, 'register_key');
    if (reg !== undefined) conds.push(Prisma.sql`b.register_key = ${reg}`);
    const stream = this.param(q, 'stream');
    if (stream !== undefined) conds.push(Prisma.sql`b.stream_code = ${stream}`);
    const group = this.param(q, 'group_id');
    if (group !== undefined) {
      if (!this.isUuid(group)) throw this.problems.validation([{ path: '/group_id', code: 'invalid', message: 'group_id is a uuid.' }]);
      conds.push(Prisma.sql`b.group_id = ${group}::uuid`);
    }
    if (cursor) conds.push(Prisma.sql`(b.created_at, b.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    // 0083: the caller's uploads still being staged come first (status parsing), on the first page of an unfiltered list or of status=parsing
    const parsing: Record<string, unknown>[] = [];
    if (!cursor && (status === undefined || status === 'parsing') && template === undefined && reg === undefined && stream === undefined && group === undefined) {
      const r = await this.db.tx.$queryRaw<{ r: UploadJson[] | null }[]>(Prisma.sql`SELECT imp_uploads_running_json() AS r`);
      for (const u of r[0]?.r ?? []) parsing.push(await this.uploadDto(u));
    }
    if (status === 'parsing') return { items: parsing, page: { limit, next_cursor: null } };
    const rows = await this.db.tx.$queryRaw<BatchRow[]>(this.batchSelect(Prisma.join(conds, ' AND '), Prisma.sql`ORDER BY b.created_at DESC, b.id DESC LIMIT ${limit + 1}`));
    const page = rows.slice(0, limit);
    return { items: [...parsing, ...(await this.dtos(page))], page: { limit, next_cursor: this.nextCursorOf(rows, limit, (last) => [last.ts, last.id]) } };
  }

  async listRows(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.getBatch(auth, id);
    const { limit, cursor } = this.pageOf(q, 3);
    if (cursor && !(/^[0-9]{1,9}$/.test(cursor[0] as string) && /^[0-9]{1,9}$/.test(cursor[1] as string) && this.isUuid(cursor[2]))) {
      throw this.problems.badRequest('The cursor is not valid.');
    }
    const action = this.param(q, 'action');
    if (action !== undefined && !['create', 'update', 'unchanged', 'error'].includes(action)) throw this.problems.validation([{ path: '/action', code: 'invalid', message: 'action is create, update, unchanged or error.' }]);
    const decision = this.param(q, 'decision');
    if (decision !== undefined && !['pending', 'approved', 'rejected', 'pending_previous_approval', 'saved'].includes(decision)) {
      throw this.problems.validation([{ path: '/decision', code: 'invalid', message: 'decision is pending, approved, rejected, pending_previous_approval or saved.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{
      id: string; sheet: string; row_no: number; row_key: string | null; action: string; diff: Record<string, unknown> | null; errors: unknown[] | null; eff_decision: string;
      decided_by: string | null; decision_note: string | null; register_record_id: string | null; site_code: string | null; record_type: string | null; hold_reason: string | null; record_state: string | null;
      task_code: string | null; task_id: string | null; site_id: string | null; warnings: unknown[] | null; source_ref: string | null; ord: number;
    }[]>(Prisma.sql`
      SELECT r.id::text AS id, r.sheet, r.row_no, r.row_key, r.action, r.diff, r.errors, r.eff_decision, r.decided_by::text AS decided_by, r.decision_note,
        r.register_record_id::text AS register_record_id, r.site_code, r.record_type, r.hold_reason, r.record_state,
        r.task_code, r.task_instance_id::text AS task_id, r.site_id::text AS site_id, r.warnings, r.source_ref, r.ord
      FROM v_import_rows r
      WHERE r.batch_id = ${id}::uuid
        ${action !== undefined ? Prisma.sql`AND r.action = ${action}` : Prisma.empty}
        ${decision !== undefined ? Prisma.sql`AND r.eff_decision = ${decision} AND r.action IN ('create', 'update')` : Prisma.empty}
        ${cursor ? Prisma.sql`AND (r.ord, r.row_no, r.id) > (${Number(cursor[0])}::int, ${Number(cursor[1])}::int, ${String(cursor[2])}::uuid)` : Prisma.empty}
      ORDER BY r.ord, r.row_no, r.id LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const refs = await this.view.userRefs([...new Set(page.map((r) => r.decided_by).filter((x): x is string => !!x))]);
    return {
      items: page.map((r) => {
        const item: Record<string, unknown> = {
          id: r.id,
          sheet: r.sheet,
          row_no: r.row_no,
          key: r.row_key,
          action: r.action,
          diff: r.diff ?? {},
          errors: r.errors ?? [],
          decision: r.eff_decision,
          note: r.decision_note,
          site_code: r.site_code,
          record_type: r.record_type,
          record_id: r.register_record_id,
          task_code: r.task_code,
          task_id: r.task_id,
          site_id: r.site_id,
          warnings: r.warnings ?? [],
          source_ref: r.source_ref,
        };
        if (r.hold_reason) item.hold_reason = r.hold_reason;
        if (r.decided_by && refs.get(r.decided_by)) item.decided_by = refs.get(r.decided_by);
        return item;
      }),
      page: { limit, next_cursor: this.nextCursorOf(rows, limit, (last) => [String(last.ord), String(last.row_no), last.id]) },
    };
  }


  /**
   * P4 (migration 0365): the error report of a batch, an .xlsx the person who sent the data can correct and send again. The refused rows (errors and duplicates) are written back
   * in the layout of the approved template (hidden `_tpl` sheet, the header row as issued) with the values the file had, so the corrected file is uploaded as it is; the reasons
   * are on the extra sheet "Errors" (file row, key, column, reason), never in an extra column of the Data sheet, which the upload would refuse. A New sites, stream or Master
   * batch has no register layout to write back: its report is the "Errors" sheet alone. Reading it is audited like a template download.
   */
  async errorReport(auth: AuthContext, id: string): Promise<{ buffer: Buffer; fileName: string }> {
    const b = await this.getBatch(auth, id) as { template_id: string; register_key: string | null; entity: string | null; stream: string | null };
    const rows = await this.db.tx.$queryRaw<ErrorReportRow[]>(Prisma.sql`
      SELECT r.sheet, r.row_no, r.row_key, r.site_code, r.record_type, r.payload, r.errors, r.task_code
      FROM v_import_rows r WHERE r.batch_id = ${id}::uuid AND r.action = 'error' ORDER BY r.ord, r.row_no, r.id LIMIT 5000`);
    const errorsSheet = (wb: ExcelWorkbook) => {
      const ws = wb.addWorksheet('Errors', { properties: { tabColor: { argb: 'FFB3261E' } } });
      ws.addRow(['Row in the file', 'Sheet', 'Key', 'Site ID', 'Task', 'Column', 'Reason code', 'Reason']);
      ws.getRow(1).font = { bold: true };
      for (const r of rows) {
        const errs = r.errors?.length ? r.errors : [{}];
        for (const e of errs) ws.addRow([r.row_no, r.sheet, r.row_key ?? '', r.site_code ?? '', r.task_code ?? '', e.column ?? '', e.code ?? '', e.message ?? e.code ?? '']);
      }
      [14, 14, 28, 14, 12, 26, 22, 80].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    };
    let buffer: Buffer;
    const t = b.register_key && !b.stream && b.entity !== 'site' ? await this.templates.current(b.template_id) : null;
    if (t && t.kind === 'register') {
      const layout = rows.map((r) => {
        const out: Record<string, unknown> = { site_code: r.site_code, record_type: r.record_type };
        for (const c of t.columns) {
          if (c.kind === 'field') out[c.code] = r.payload?.data?.[c.code];
          else if (c.kind === 'custom') out[c.code] = r.payload?.custom?.[c.code];
          if (Array.isArray(out[c.code])) out[c.code] = (out[c.code] as unknown[]).map(String).join('; ');
        }
        return out;
      });
      const me = await this.db.tx.$queryRaw<{ employee_id: string | null }[]>(Prisma.sql`SELECT employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
      buffer = await this.templates.build(t, t.columns, layout, { prefill: false, employeeId: me[0]?.employee_id?.trim() ?? null, issuedAt: new Date(), extra: errorsSheet });
    } else {
      const wb = createExcelWorkbook('templates-import');
      wb.creator = 'Workspace';
      errorsSheet(wb);
      buffer = await writeExcelWorkbookBuffer('templates-import', wb);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('import_batch.error_report', 'import_batch', ${id}::text, NULL, ${JSON.stringify({ template_id: b.template_id, rows: rows.length })}::jsonb, NULL)`);
    return { buffer, fileName: `${b.template_id}_errors_${new Date().toISOString().slice(0, 10)}.xlsx` };
  }

  // ------------------------------------------------------------------ writes
  private async call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT imp_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      const r = rows[0]?.r;
      if (r === undefined || r === null) throw new ProblemException(500, 'internal_error', {});
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT imp_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = this.mapError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT imp_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
  }

  /** 0083: a send or a decision on an upload that is still being staged waits for its end. */
  private async refuseParsing(id: string, e: unknown): Promise<never> {
    const u = e instanceof ProblemException && e.getStatus() === 404 ? await this.uploadOf(id) : null;
    if (u && u.state === 'running') {
      throw new ProblemException(409, 'upload_processing', { detail: 'The file is still being checked. Wait until it ends, then send its batch.', extra: { upload_id: u.upload_id } });
    }
    throw e;
  }

  async submit(auth: AuthContext, id: string, ifMatch: string | undefined): Promise<Record<string, unknown>> {
    const version = this.versionOf(ifMatch);
    const batch = await this.getBatch(auth, id).catch((e: unknown) => this.refuseParsing(id, e));
    const until = await this.stepUp.validUntil(auth);
    // 0074 / 0075: a big batch (New sites, register, stream) is sent in the background; a stream send then synchronises the documents of each chunk's tasks in that chunk
    const queued = await this.queue(auth, id, Prisma.sql`SELECT imp_async_start(${id}::uuid, ${version}::int, 'submit', NULL, NULL, NULL, NULL, ${until}::timestamptz) AS r`);
    if (queued) return queued;
    if (batch.stream) {
      // as on the task screen: the conditional documents that apply now are slots before the engine counts the missing ones
      const tasks = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT DISTINCT r.task_instance_id::text AS id FROM import_batch_rows r
        WHERE r.batch_id = ${id}::uuid AND r.task_instance_id IS NOT NULL AND r.action = 'update' AND r.task_submitted_at IS NULL AND r.decision IN ('pending', 'pending_previous_approval')`);
      for (const t of tasks) await this.documents.syncTaskById(t.id);
    }
    const stepOk = Boolean(until);
    const outcome = await this.call<Outcome>(auth, Prisma.sql`SELECT imp_submit_batch(${id}::uuid, ${version}::int, ${stepOk}::boolean) AS r`);
    return { ...(await this.getBatch(auth, id)), outcome };
  }

  /**
   * 0074 / 0075: a batch (New sites, register, stream) with more rows than `imports.async_rows` (default 50) is sent or decided in the background. The database checks everything now
   * (rights, state, If-Match, note, step-up) and records the run; the answer is the batch in status `processing` with `accepted: true` (the controller
   * answers 202). Null: the request runs as before.
   */
  private async queue(auth: AuthContext, id: string, sql: Prisma.Sql): Promise<Record<string, unknown> | null> {
    const r = await this.call<AsyncStart>(auth, sql);
    if (!r.queued || !r.job?.job_id) return null;
    this.jobs.kick(r.job.job_id);
    return { ...(await this.getBatch(auth, id)), accepted: true };
  }

  /** FR-9 (migration 1098): revert an applied register batch. The holder rule (uploader or System Admin) and every per-row right are checked by the database. */
  async revert(auth: AuthContext, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = this.versionOf(ifMatch);
    const body = this.parseBody(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), rawBody);
    await this.getBatch(auth, id).catch((e: unknown) => this.refuseParsing(id, e));
    const outcome = await this.call<Record<string, unknown>>(auth, Prisma.sql`SELECT imp_undo_batch(${id}::uuid, ${version}::int, ${body.reason}::text) AS r`);
    return { ...(await this.getBatch(auth, id)), outcome };
  }

  async decide(auth: AuthContext, id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = this.versionOf(ifMatch);
    const body = this.parseBody(decisionBody, rawBody);
    if (body.scope === 'rows' && !body.rows?.length) throw this.problems.validation([{ path: '/rows', code: 'required', message: 'Name the rows to decide.' }]);
    if (body.action === 'admin_approve' && (body.scope !== 'all' || (body.note?.trim().length ?? 0) < 3)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Approve as is covers the whole batch and needs a reason.', errors: [{ path: body.scope !== 'all' ? '/scope' : '/note', code: 'required', message: body.scope !== 'all' ? 'The scope is all.' : 'A reason of at least 3 characters is required.' }] });
    }
    if (body.action === 'reject' && body.scope === 'all' && !body.note?.trim()) {
      throw new ProblemException(422, 'note_required', { detail: 'A return needs a note.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    }
    // 0083: "discard" on an upload still being staged stops it (the uploader only; the database checks it); the parts staged so far stay as batches
    if (body.action === 'discard') {
      const u = await this.uploadOf(id);
      if (u && u.state === 'running') {
        await this.call<Record<string, unknown>>(auth, Prisma.sql`SELECT imp_upload_abandon(${id}::uuid, ${'Stopped by the uploader.'}::text) AS r`);
        const after = await this.uploadOf(id);
        return after ? this.uploadDto(after) : this.getBatchOrUpload(auth, id);
      }
    }
    const batch = await this.getBatch(auth, id).catch((e: unknown) => this.refuseParsing(id, e));
    // the level action needs the grid right on the register's module: approve for L2 (the database checks the level holders again for every row)
    const key = String(batch.register_key ?? '');
    const mod = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${key}`);
    const module = (batch.stream || batch.entity) ? 'sites' : mod[0]?.module_key;
    if (module && (body.action === 'approve' || body.action === 'review')) {
      const regs = await this.access.regions(module, body.action === 'approve' ? 'approve' : 'view');
      if (regs !== null && regs.length === 0) throw this.problems.forbidden('action_forbidden', `You need ${body.action === 'approve' ? 'approve' : 'view'} on ${module}.`);
    }
    const until = await this.stepUp.validUntil(auth);
    // 0074: a New sites approval; 0075: an approval, a review or a return of a register or a stream batch (a discard is one statement and stays in the request)
    if (body.action !== 'discard') {
      const queued = await this.queue(auth, id, Prisma.sql`SELECT imp_async_start(${id}::uuid, ${version}::int, 'decide', ${body.action}::text, ${body.scope}::text,
        ${body.rows ? JSON.stringify(body.rows) : null}::jsonb, ${body.note ?? null}::text, ${until}::timestamptz) AS r`);
      if (queued) return queued;
    }
    const stepOk = Boolean(until);
    const outcome = await this.call<Outcome>(
      auth,
      Prisma.sql`SELECT imp_decide_batch(${id}::uuid, ${version}::int, ${body.action}::text, ${body.scope}::text, ${body.rows ? JSON.stringify(body.rows) : null}::jsonb,
        ${body.note ?? null}::text, ${stepOk}::boolean) AS r`,
    );
    return { ...(await this.getBatch(auth, id)), outcome };
  }
}
