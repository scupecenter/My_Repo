import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { SiteLocksService } from '../sites/site-locks.service';
import { TaskViewService } from '../workflow/task-view.service';
import { ImportJobsService } from '../templates/import-jobs.service';
import { UPLOAD_ASYNC_FACTOR } from '../templates/import.service';
import { TPL_SHEET } from '../templates/templates.service';
import type { UploadedFile } from '../templates/upload.interceptor';
import { guardXlsx, normalizeSpreadsheetPrefixes } from '../templates/xlsx-guard';
import { OoxmlError, OoxmlWorkbook, SheetCell, masterHeaders } from './ooxml-reader';
import { RegisterSheets, RegisterTemplate, loadRegisterMaps, withHeaderAliases, readRegisterSheets, registerSheetNames } from './register-sheets';
import { limit } from '../ops/ops-limits';

/**
 * Q1 and Q211: the admin-only legacy import of the real Site Master (no `_tpl`) and the comparison report.
 * The file passes the same package guard as a template (macros, embedded objects, external links, size, zip bomb). The database identifies it,
 * checks its structure and writes the differences (mi_stage_run); nothing else changes until an admin applies the run (mi_apply_run, reason and
 * step-up), which enters the typed task columns through the TPL-MASTER staging and the normal batch flow. Every use goes to the System Log and the audit.
 */

export type LegacyRejectReason = 'not_xlsx' | 'macros_not_allowed' | 'size_or_rows_exceeded' | 'not_a_master' | 'structure_mismatch' | 'is_pmis_template';

const DIFF_KINDS = ['diff', 'missing_in_pmis', 'missing_in_master', 'exception'];
const RESOLUTIONS = ['open', 'pmis_correct', 'master_correct', 'fixed', 'ignored'];

const applyBody = z.object({
  mode: z.enum(['submit', 'draft']), reason: z.string().trim().min(3).max(2000),
  // Q462 (0073): mark the batches "historical load: accept without documents" (a System Admin under the open waiver)
  // 0092 (owner decision 2026-11-12, "Direct approval"): approve every submitted task of the load at once as an admin override (no L2); historical load only
  // 0093 (owner decision 2026-11-12, "Everything from the one file"): also load the register sheets of the run's stored file; historical load only
  // 0122 (owner decision 2026-11-17, "Re-apply the file with direct approval"): apply again a file that was already applied; with approve_directly only
  historical_load: z.object({
    reason: z.string().trim().min(3).max(2000), approve_directly: z.boolean().optional(), registers: z.boolean().optional(), reapply: z.boolean().optional(),
  }).strict().optional(),
  // 0155 (owner request 2026-11-25, Q350): create the sites of the file that are not in Sham PMIS first (a System Admin, or the holder of both L1 and L2 of
  // the Matrix row site_creation), then enter their task dates and register rows
  create_sites: z.boolean().optional(),
  // 6050 (upload policy ask_authorized_uploader): the applier confirms that the locked sites of the file are opened; without it the apply answers 409 and lists them
  accept_locked_sites: z.boolean().optional(),
}).strict().superRefine((b, ctx) => {
  if (b.historical_load?.approve_directly && b.mode !== 'submit') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mode'], message: 'Approving directly is for the submit mode of the historical load.' });
  }
  if (b.historical_load?.reapply && !b.historical_load.approve_directly) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['historical_load', 'approve_directly'], message: 'Re-applying a file that was already applied is done with the direct approval.' });
  }
});
const resolveBody = z.object({ resolution: z.enum(['open', 'pmis_correct', 'master_correct', 'fixed', 'ignored']), note: z.string().max(1000).optional() }).strict();

interface RunRow {
  id: string; file_name: string; file_sha256: string; file_size: bigint; status: string; structure: Record<string, unknown>; summary: Record<string, unknown>;
  created_by: string; created_at: Date; applied_by: string | null; applied_at: Date | null; apply_reason: string | null; apply_mode: string | null; group_id: string | null;
  outcome: Record<string, unknown> | null; version: number; has_file: boolean; ts: string; progress: Record<string, unknown> | null; staging: Record<string, unknown> | null;
  applying: Record<string, unknown> | null;
  applied_before_id: string | null; applied_before_at: Date | null;
}

/** 0155: who may use the option "Create the sites that are not in Sham PMIS from the Master" (mcs_offer, decided by the database). */
interface CreateSitesOffer { allowed: boolean; admin: boolean; regions: number[]; reason: string | null }

interface DiffRow {
  id: string; ord: number; sheet: string; row_no: number | null; source_ref: string | null; site_code: string | null; site_id: string | null; region_id: number | null;
  master_col: string | null; header: string | null; field: string | null; master_value: string | null; sham_value: string | null; kind: string; reason: string; applicable: boolean;
  resolution: string; resolution_note: string | null; resolved_by: string | null; resolved_at: Date | null;
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

@Injectable()
export class MasterImportService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly syslog: SyslogService,
    private readonly limiter: RateLimiter,
    private readonly storage: StorageService,
    private readonly view: TaskViewService,
    private readonly jobs: ImportJobsService,
    private readonly locks: SiteLocksService,
  ) {}

  /** The upload policy in force (imports.upload_policy, migrations 0492 and 1410): enforce, accept_incomplete, valid_rows_only or ask_authorized_uploader (6050); anything else reads as enforce. */
  private async uploadPolicy(): Promise<'enforce' | 'accept_incomplete' | 'valid_rows_only' | 'ask_authorized_uploader'> {
    const r = await this.db.tx.$queryRaw<{ p: string }[]>(Prisma.sql`SELECT imports_upload_policy_json() ->> 'policy' AS p`);
    const p = r[0]?.p;
    return p === 'accept_incomplete' || p === 'valid_rows_only' || p === 'ask_authorized_uploader' ? p : 'enforce';
  }

  private async canUse(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT mi_can_use() AS ok`);
    return r[0]?.ok === true;
  }

  private async requireUse(): Promise<void> {
    if (!(await this.canUse())) throw problems.forbidden('action_forbidden', 'The legacy Master import is for a System Admin or a delegate of templates administer.');
  }

  private async reject(auth: AuthContext, requestId: string | undefined, reason: LegacyRejectReason | string, detail: string, ctx: Record<string, unknown>): Promise<never> {
    await this.syslog.write('warn', `legacy Master import rejected: ${reason}`, { reason, detail, ...ctx }, auth.user.id, requestId, 'master-import');
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason }, commit: true });
  }

  // ------------------------------------------------------------------ upload (preview)
  async upload(auth: AuthContext, file: UploadedFile | undefined, requestId: string | undefined): Promise<Record<string, unknown>> {
    const perMinute = limit('rate.import_per_minute'); // 0913 (S-3)
    if (perMinute > 0) {
      const wait = await this.limiter.hit(`import:${auth.user.id}`, perMinute);
      if (wait > 0) {
        await this.syslog.write('warn', 'import_rate_limited', { limit: perMinute }, auth.user.id);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many imports were started in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
    await this.requireUse();
    if (!file || file.size === 0) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the Site Master as the form field "file".' }]);
    const sha = sha256(file.buffer);
    const ctx: Record<string, unknown> = { file_name: file.originalname.slice(0, 200), size: file.size, sha256: sha };
    const guard = guardXlsx(file.originalname, file.buffer);
    if (!guard.ok) return this.reject(auth, requestId, guard.reason ?? 'not_xlsx', guard.detail ?? 'The file is not accepted.', ctx);

    // a file with prefixed SpreadsheetML is rewritten to the plain form, and the rewrite passes the same guard before it is read
    const repacked = normalizeSpreadsheetPrefixes(file.buffer);
    const source = repacked && guardXlsx(file.originalname, repacked).ok ? repacked : file.buffer;
    let wb: OoxmlWorkbook;
    try {
      wb = new OoxmlWorkbook(source, ['Master', 'Setting']);
    } catch (e) {
      if (e instanceof OoxmlError) return this.reject(auth, requestId, 'not_xlsx', 'The file could not be read as a spreadsheet workbook.', ctx);
      throw e;
    }
    if (wb.sheetNames.includes(TPL_SHEET)) {
      return this.reject(auth, requestId, 'is_pmis_template', 'This file is a template issued by Sham PMIS (it has the _tpl sheet): upload it on the Templates page. The legacy path is for the real Master only.', ctx);
    }
    const master = wb.sheet('Master', limit('master_import.max_rows') + 10);
    const headers = master ? masterHeaders(master) : [];
    const rows: { row_no: number; cells: Record<string, SheetCell> }[] = [];
    if (master) {
      for (const [n, cells] of [...master.rows.entries()].sort((a, b) => a[0] - b[0])) {
        if (n <= 3) continue;
        // a row holds data when one of its cells is typed (the formula rows of an empty Master are skipped)
        if (![...cells.values()].some((c) => !c.f && c.v !== null)) continue;
        if (rows.length >= limit('master_import.max_rows')) return this.reject(auth, requestId, 'size_or_rows_exceeded', `The Master sheet has more than ${limit('master_import.max_rows')} rows.`, ctx);
        const out: Record<string, SheetCell> = {};
        for (const [L, c] of cells) if (c.v !== null && c.v !== '' && !c.e) out[L] = c;
        rows.push({ row_no: n, cells: out });
      }
    }
    const staff = this.staffRows(wb);

    // the original is kept as it was uploaded (never given a _tpl sheet)
    const key = newObjectKey('imports');
    await this.storage.store.put(key, file.buffer);
    // 0083: a Master with more data rows than imports.async_rows is compared in the background: the identification and structure checks and the run
    // (status staging) now, the rows chunk by chunk under the same person's signed context (ImportJobsService, imp_upload_step)
    // (the rows that name a site count: a formula or numbering row of an empty Master is compared in no time)
    const siteCol = headers.find((h) => /(^|\/\s*)Site ID$/i.test(h.header.trim()))?.col ?? 'B';
    const siteRows = rows.filter((r) => { const c = r.cells[siteCol]; return !!c && !c.f && String(c.v ?? '').trim() !== ''; }).length;
    if (siteRows > (await this.asyncRows())) return this.startStaging(auth, requestId, ctx, file, sha, key, wb.sheetNames, headers, rows, staff);
    let id: string;
    await this.db.tx.$executeRaw`SAVEPOINT mi_stage`;
    try {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT mi_stage_run(${file.originalname.slice(0, 200)}::text, ${sha}::text, ${file.size}::bigint, ${key}::text, ${JSON.stringify(wb.sheetNames)}::jsonb,
          ${JSON.stringify(headers)}::jsonb, ${JSON.stringify(rows)}::jsonb, ${JSON.stringify(staff)}::jsonb)::text AS id`);
      id = (r[0] as { id: string }).id;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT mi_stage`;
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT mi_stage`;
      if (p.code === 'template_rejected') {
        const reason = String((p.opts.extra as { reason?: string } | undefined)?.reason ?? 'not_a_master');
        return this.reject(auth, requestId, reason, p.opts.detail ?? 'The file is not the Site Master.', ctx);
      }
      throw p;
    }
    return this.getRun(auth, id);
  }

  /** 0083: the data rows above which a legacy Master is compared in the background (as the template uploads: 4 x imports.async_rows, default 200). */
  private async asyncRows(): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ r: { async_rows?: number } | null }[]>(Prisma.sql`SELECT imports_async_json() AS r`);
    const n = Number(r[0]?.r?.async_rows);
    return UPLOAD_ASYNC_FACTOR * (Number.isFinite(n) && n > 0 ? n : 50);
  }

  private async startStaging(
    auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, file: UploadedFile, sha: string, key: string, sheets: string[], headers: unknown,
    rows: unknown[], staff: unknown[],
  ): Promise<Record<string, unknown>> {
    const until = await this.stepUp.validUntil(auth);
    let started: { run_id: string; upload_id: string };
    await this.db.tx.$executeRaw`SAVEPOINT mi_stage`;
    try {
      const r = await this.db.tx.$queryRaw<{ r: { run_id: string; upload_id: string } }[]>(Prisma.sql`
        SELECT mi_stage_start(${file.originalname.slice(0, 200)}::text, ${sha}::text, ${file.size}::bigint, ${key}::text, ${JSON.stringify(sheets)}::jsonb,
          ${JSON.stringify(headers)}::jsonb, ${JSON.stringify(rows)}::jsonb, ${JSON.stringify(staff)}::jsonb, ${until}::timestamptz) AS r`);
      started = (r[0] as { r: { run_id: string; upload_id: string } }).r;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT mi_stage`;
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT mi_stage`;
      if (p.code === 'template_rejected') {
        const reason = String((p.opts.extra as { reason?: string } | undefined)?.reason ?? 'not_a_master');
        return this.reject(auth, requestId, reason, p.opts.detail ?? 'The file is not the Site Master.', ctx);
      }
      throw p;
    }
    this.jobs.kick(started.upload_id);
    return { ...(await this.getRun(auth, started.run_id)), accepted: true };
  }

  /** The Project Staff block of the Setting sheet (Name, Role, Region, Status under the title "Project Staff"). */
  private staffRows(wb: OoxmlWorkbook): { row_no: number; name: string | null; role: string | null; region: string | null; status: string | null }[] {
    const s = wb.sheet('Setting', 2000, 200);
    if (!s) return [];
    const title = s.rows.get(1);
    let start: number | null = null;
    for (const [L, c] of title ?? []) if (String(c.v ?? '').trim().toLowerCase() === 'project staff') start = [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    if (start === null) return [];
    const L = (i: number): string => {
      let out = '';
      for (let n = i; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
      return out;
    };
    const t = (c: SheetCell | undefined): string | null => (c && c.v !== null && !c.f ? String(c.v).trim() || null : null);
    const out: { row_no: number; name: string | null; role: string | null; region: string | null; status: string | null }[] = [];
    for (const [n, cells] of s.rows) {
      if (n < 3) continue;
      const row = { row_no: n, name: t(cells.get(L(start))), role: t(cells.get(L(start + 1))), region: t(cells.get(L(start + 2))), status: t(cells.get(L(start + 3))) };
      if (row.name || row.role) out.push(row);
    }
    return out.sort((a, b) => a.row_no - b.row_no).slice(0, 2000);
  }

  // ------------------------------------------------------------------ reads
  private runSelect(where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Prisma.Sql {
    return Prisma.sql`
      SELECT r.id::text AS id, r.file_name, r.file_sha256, r.file_size, r.status, r.structure, r.summary, r.created_by::text AS created_by, r.created_at,
        r.applied_by::text AS applied_by, r.applied_at, r.apply_reason, r.apply_mode, r.group_id::text AS group_id, r.outcome, r.version, r.storage_key IS NOT NULL AS has_file,
        mi_run_progress_json(r.id) AS progress, mi_run_staging_json(r.id) AS staging, mi_run_applying_json(r.id) AS applying,
        ab.id::text AS applied_before_id, ab.applied_at AS applied_before_at,
        to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts
      FROM master_reconciliation_runs r
      LEFT JOIN LATERAL (SELECT x.id, x.applied_at FROM master_reconciliation_runs x WHERE x.file_sha256 = r.file_sha256 AND x.status = 'applied' AND x.id <> r.id
                         ORDER BY x.applied_at DESC NULLS LAST, x.id LIMIT 1) ab ON true
      WHERE ${where} ${tail}`;
  }

  /** 0155: the offer of the option to create the missing sites (the database decides: a System Admin, or the holder of both levels of site_creation). */
  private async createSitesOffer(): Promise<CreateSitesOffer> {
    const r = await this.db.tx.$queryRaw<{ o: CreateSitesOffer | null }[]>(Prisma.sql`SELECT mcs_offer() AS o`);
    const o = r[0]?.o;
    return { allowed: o?.allowed === true, admin: o?.admin === true, regions: Array.isArray(o?.regions) ? o.regions : [], reason: o?.reason ?? null };
  }

  private async runDtos(rows: RunRow[]): Promise<Record<string, unknown>[]> {
    const refs = await this.view.userRefs([...new Set(rows.flatMap((r) => [r.created_by, r.applied_by]).filter((x): x is string => !!x))]);
    const offer = rows.length > 0 ? await this.createSitesOffer() : null;
    return rows.map((r) => ({
      id: r.id, file_name: r.file_name, file_sha256: r.file_sha256, file_size: Number(r.file_size), status: r.status, structure: r.structure, summary: r.summary,
      created_by: refs.get(r.created_by) ?? { id: r.created_by }, created_at: r.created_at,
      applied_by: r.applied_by ? refs.get(r.applied_by) ?? { id: r.applied_by } : null, applied_at: r.applied_at, apply_reason: r.apply_reason, apply_mode: r.apply_mode,
      group_id: r.group_id, outcome: r.outcome, has_file: r.has_file, version: r.version,
      // 0075: the background sends of the batches of an applied run (null when every batch was sent in the request)
      progress: r.progress ?? null,
      // 0083: the comparison of a big file in the background (status staging, then previewed; failed when it could not end); null for a file compared in the request
      staging: r.staging ?? null,
      // 0086: the apply of a big file in the background (status applying, then applied; back to previewed with the error when it could not end)
      applying: r.applying ?? null,
      // 0122: another run applied the same file (same SHA-256): a plain apply is refused; a System Admin may re-apply it with direct approval
      applied_before: r.applied_before_id ? { run_id: r.applied_before_id, applied_at: r.applied_before_at } : null,
      // 0155: whether the caller may create the sites of the file that are not in Sham PMIS (the reason when not)
      create_sites_offer: offer,
    }));
  }

  async getRun(_auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    await this.requireUse();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<RunRow[]>(this.runSelect(Prisma.sql`r.id = ${id}::uuid`));
    if (!rows[0]) throw problems.notFound('The import run does not exist.');
    return (await this.runDtos(rows))[0] as Record<string, unknown>;
  }

  async listRuns(_auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.requireUse();
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    if (cursor) conds.push(Prisma.sql`(r.created_at, r.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    const rows = await this.db.tx.$queryRaw<RunRow[]>(this.runSelect(Prisma.join(conds, ' AND '), Prisma.sql`ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1}`));
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.runDtos(page), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null } };
  }

  private diffWhere(id: string, q: Record<string, unknown>): Prisma.Sql {
    const conds: Prisma.Sql[] = [Prisma.sql`d.run_id = ${id}::uuid`];
    const kind = oneParam(q, 'kind');
    if (kind !== undefined) {
      if (!DIFF_KINDS.includes(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: `kind is one of ${DIFF_KINDS.join(', ')}.` }]);
      conds.push(Prisma.sql`d.kind = ${kind}`);
    }
    const res = oneParam(q, 'resolution');
    if (res !== undefined) {
      if (!RESOLUTIONS.includes(res)) throw problems.validation([{ path: '/resolution', code: 'invalid', message: `resolution is one of ${RESOLUTIONS.join(', ')}.` }]);
      conds.push(Prisma.sql`d.resolution = ${res}`);
    }
    const reason = oneParam(q, 'reason');
    if (reason !== undefined) {
      if (!/^[a-z_]{2,40}$/.test(reason)) throw problems.validation([{ path: '/reason', code: 'invalid', message: 'reason is a code.' }]);
      conds.push(Prisma.sql`d.reason = ${reason}`);
    }
    const site = oneParam(q, 'site_code');
    if (site !== undefined) conds.push(Prisma.sql`upper(d.site_code) = upper(${site.slice(0, 60)})`);
    return Prisma.join(conds, ' AND ');
  }

  async listDiffs(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.getRun(auth, id);
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 1);
    if (cursor && !/^[0-9]{1,9}$/.test(cursor[0] as string)) throw problems.badRequest('The cursor is not valid.');
    const rows = await this.db.tx.$queryRaw<DiffRow[]>(Prisma.sql`
      SELECT d.id::text AS id, d.ord, d.sheet, d.row_no, d.source_ref, d.site_code, d.site_id::text AS site_id, d.region_id, d.master_col, d.header, d.field, d.master_value,
        d.sham_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_by::text AS resolved_by, d.resolved_at
      FROM master_reconciliation_diffs d WHERE ${this.diffWhere(id, q)} ${cursor ? Prisma.sql`AND d.ord > ${Number(cursor[0])}::int` : Prisma.empty}
      ORDER BY d.ord LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.diffDtos(page), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([String(last.ord)]) : null } };
  }

  private async diffDtos(rows: DiffRow[]): Promise<Record<string, unknown>[]> {
    const refs = await this.view.userRefs([...new Set(rows.map((r) => r.resolved_by).filter((x): x is string => !!x))]);
    return rows.map((r) => ({
      id: r.id, sheet: r.sheet, row_no: r.row_no, source_ref: r.source_ref, site_code: r.site_code, site_id: r.site_id, region_id: r.region_id, master_col: r.master_col,
      header: r.header, field: r.field, master_value: r.master_value, sham_value: r.sham_value, kind: r.kind, reason: r.reason, applicable: r.applicable,
      resolution: r.resolution, resolution_note: r.resolution_note, resolved_by: r.resolved_by ? refs.get(r.resolved_by) ?? { id: r.resolved_by } : null, resolved_at: r.resolved_at,
    }));
  }

  // ------------------------------------------------------------------ writes
  private async call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT mi_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT mi_call`;
      return rows[0]?.r as T;
    } catch (e) {
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT mi_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
  }

  async apply(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const perMinute = limit('rate.import_per_minute'); // 0913 (S-3)
    if (perMinute > 0) {
      const wait = await this.limiter.hit(`import:${auth.user.id}`, perMinute);
      if (wait > 0) {
        await this.syslog.write('warn', 'import_rate_limited', { limit: perMinute }, auth.user.id);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many imports were started in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
    const version = parseIfMatch(ifMatch);
    const body = parse(applyBody, raw);
    const run = await this.getRun(auth, id);
    // 0083: a run still compared in the background, or whose comparison failed, cannot be applied (the database refuses it too)
    if (run.status === 'staging') {
      throw new ProblemException(409, 'upload_processing', { detail: 'The file is still being compared. Wait until the comparison ends.', extra: { run_id: id } });
    }
    if (run.status === 'failed') throw new ProblemException(409, 'invalid_transition', { detail: 'The comparison of this file did not end: upload the file again.' });
    // 0086: a file applied in the background cannot be applied again while that run goes on (the database refuses it too)
    if (run.status === 'applying') {
      throw new ProblemException(409, 'upload_processing', { detail: 'This file is being applied in the background. Wait until it ends.', extra: { run_id: id } });
    }
    if (body.historical_load) {
      // Q462: a System Admin (never a delegate), then a step-up; the database checks both again, and the open waiver
      const a = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT coalesce(app_actor_is_system_admin(), false) AS ok`;
      if (!a[0]?.ok) throw problems.forbidden('action_forbidden', 'Only a System Admin can accept a batch without documents (historical load).');
      await this.stepUp.require(auth);
    }
    if (body.create_sites) {
      // 0155: a System Admin, or the holder of both L1 and L2 of the Matrix row site_creation, then a step-up; the database checks both again, and every row
      const offer = await this.createSitesOffer();
      if (!offer.allowed) throw problems.forbidden('action_forbidden', offer.reason ?? 'You may not create sites from the Master.');
      await this.stepUp.require(auth);
    }
    // D49 part 3 (0492): the upload policy of Settings > Data > Imports. enforce (default) changes nothing. accept_incomplete opens the sites of the file first,
    // through the switch of the screens (unlock right of each region, reason, step-up, audit per site), so the data enters in any order and an approval that bypasses
    // a lock is flagged. The historical load opens its sites itself. The sites a create_sites apply creates are not in the file yet and keep their locks.
    if (!body.historical_load && (await this.uploadPolicy()) === 'accept_incomplete') {
      await this.locks.openRunSites(auth, id, `Upload policy accept incomplete, Master import run ${id}: ${body.reason}`.slice(0, 2000));
    }
    // 6050: the upload policy ask_authorized_uploader. The apply does not open locked sites by itself and does not refuse the file: it asks. Without
    // accept_locked_sites it answers 409 (extra.needs = accept_locked_sites) with the locked sites of the file; with it, the sites are opened through the same
    // door as accept_incomplete (the unlock right of each region, the reason, the step-up, an audit row per site). A caller without the unlock right gets 403 from
    // that door and is told to ask an authorized uploader. No new right, role or key.
    if (!body.historical_load && (await this.uploadPolicy()) === 'ask_authorized_uploader') {
      const locked = await this.db.tx.$queryRaw<{ site_code: string }[]>(Prisma.sql`
        SELECT DISTINCT s.site_code FROM master_reconciliation_rows r JOIN sites s ON s.id = r.site_id WHERE r.run_id = ${id}::uuid AND s.workflow_locks ORDER BY s.site_code LIMIT 200`);
      if (locked.length > 0) {
        if (!body.accept_locked_sites) {
          throw new ProblemException(409, 'invalid_transition', {
            detail: 'This file has sites whose sequencing locks are on. An authorized uploader (the holder of the unlock right) can accept the upload, which opens them. Confirm to continue.',
            extra: { run_id: id, needs: 'accept_locked_sites', locked_sites: locked.map((l) => l.site_code), count: locked.length },
          });
        }
        try {
          await this.locks.openRunSites(auth, id, `Upload policy ask authorized uploader, accepted by the applier, Master import run ${id}: ${body.reason}`.slice(0, 2000));
        } catch (e) {
          if (e instanceof ProblemException && e.getStatus() === 403) {
            // 9555: a caller without the unlock right cannot accept the upload. Instead of failing, the file is held: an
            // import_held_uploads row carries the run and the refusal report (the locked sites) until an authorized uploader
            // accepts (the upload goes ahead) or rejects it, or the requester withdraws it. The API answers held.
            const held = await this.db.tx.$queryRaw<{ id: string }[]>`INSERT INTO import_held_uploads (run_id, requested_by) VALUES (${id}::uuid, ${auth.user.id}::uuid) RETURNING id`;
            return { held: true, held_id: held[0]!.id, run_id: id, locked_sites: locked.map((l) => l.site_code), version: run.version };
          }
          throw e;
        }
      }
    }
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    const hl = body.historical_load;
    // 0093: the register sheets are read here, from the file stored with the run (never from the request); the database checks the file's SHA-256 again
    const registers = hl?.registers ? await this.readRegisters(auth, id, String(run.file_name), String(run.file_sha256)) : null;
    const hist = hl
      ? { reason: hl.reason, ...(hl.approve_directly ? { approve_directly: true } : {}), ...(hl.registers ? { registers: true } : {}), ...(hl.reapply ? { reapply: true } : {}) }
      : null;
    // 0075: a staged batch with more rows than imports.async_rows is sent in the background (its run is started here once the request commits)
    const outcome = await this.call<Record<string, unknown>>(auth, body.create_sites
      ? Prisma.sql`SELECT mi_apply_run(${id}::uuid, ${version}::int, ${body.mode}::text, ${body.reason}::text, ${stepOk}::boolean, ${hist ? JSON.stringify(hist) : null}::jsonb, ${registers ? JSON.stringify(registers) : null}::jsonb, true) AS r`
      : registers
      ? Prisma.sql`SELECT mi_apply_run(${id}::uuid, ${version}::int, ${body.mode}::text, ${body.reason}::text, ${stepOk}::boolean, ${JSON.stringify(hist)}::jsonb, ${JSON.stringify(registers)}::jsonb) AS r`
      : hist
        ? Prisma.sql`SELECT mi_apply_run(${id}::uuid, ${version}::int, ${body.mode}::text, ${body.reason}::text, ${stepOk}::boolean, ${JSON.stringify(hist)}::jsonb) AS r`
        : Prisma.sql`SELECT mi_apply_run(${id}::uuid, ${version}::int, ${body.mode}::text, ${body.reason}::text, ${stepOk}::boolean) AS r`);
    // 0086: a file with more sites than imports.async_rows is applied in the background (status applying): 202, the run is started once the request commits
    if (outcome.queued_apply === true && typeof outcome.job_id === 'string') {
      this.jobs.kick(outcome.job_id);
      return { ...(await this.getRun(auth, id)), outcome: null, accepted: true };
    }
    const queued = ((outcome.batches ?? []) as { queued?: boolean; job_id?: string }[]).filter((b) => b.queued && b.job_id);
    this.jobs.kickInOrder(queued.map((b) => b.job_id as string));
    return { ...(await this.getRun(auth, id)), outcome, ...(queued.length > 0 ? { accepted: true } : {}) };
  }

  /**
   * 0093: the register sheets of the run's stored file (RF & Design, Acquisition, Permission Log, PR-PO, GECOL, HLC, As-Built, Risk Register), mapped onto the
   * current register templates by the shipped maps (register-sheets.ts). The stored bytes must be the file of the run (SHA-256) and pass the same package guard
   * as at the upload. Personal columns are never read.
   */
  private async readRegisters(auth: AuthContext, id: string, fileName: string, sha: string): Promise<RegisterSheets & { file_sha256: string }> {
    const k = await this.db.tx.$queryRaw<{ storage_key: string | null }[]>(Prisma.sql`SELECT storage_key FROM master_reconciliation_runs WHERE id = ${id}::uuid`);
    const key = k[0]?.storage_key;
    if (!key) throw new ProblemException(409, 'invalid_transition', { detail: 'The original file of this run is not stored: upload the Master again to load its register sheets.' });
    const chunks: Buffer[] = [];
    for await (const c of await this.storage.store.get(key)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    const buf = Buffer.concat(chunks);
    if (sha256(buf) !== sha) {
      await this.syslog.write('warn', 'legacy Master import: the stored file does not match its run', { run_id: id }, auth.user.id, undefined, 'master-import');
      throw new ProblemException(409, 'invalid_transition', { detail: 'The stored file does not match this run: upload the Master again.' });
    }
    const guard = guardXlsx(fileName, buf);
    if (!guard.ok) throw new ProblemException(422, 'template_rejected', { detail: guard.detail ?? 'The file is not accepted.', extra: { reason: guard.reason ?? 'not_xlsx' } });
    const repacked = normalizeSpreadsheetPrefixes(buf);
    const source = repacked && guardXlsx(fileName, repacked).ok ? repacked : buf;
    const aliasRows = await this.db.tx.$queryRaw<{ register: string; template_header: string; label: string }[]>(Prisma.sql`
      SELECT register, template_header, label FROM register_header_aliases WHERE is_active ORDER BY register, label`);
    const maps = withHeaderAliases(loadRegisterMaps(), aliasRows);
    const tpl = await this.db.tx.$queryRaw<RegisterTemplate[]>(Prisma.sql`
      SELECT d.template_id, d.register_key, v.version, v.columns FROM template_definitions d JOIN template_versions v ON v.template_def_id = d.id AND v.is_current
      WHERE d.kind = 'register' AND d.is_active AND d.template_id = ANY(${maps.map((m) => m.template_id)}::text[])`);
    let wb: OoxmlWorkbook;
    try {
      wb = new OoxmlWorkbook(source, registerSheetNames(maps));
    } catch (e) {
      if (e instanceof OoxmlError) throw new ProblemException(422, 'template_rejected', { detail: 'The file could not be read as a spreadsheet workbook.', extra: { reason: 'not_xlsx' } });
      throw e;
    }
    return { file_sha256: sha, ...readRegisterSheets(wb, maps, new Map(tpl.map((t) => [t.template_id, t])), limit('register_import.max_rows')) };
  }

  async resolve(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireUse();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const body = parse(resolveBody, raw);
    await this.call<Record<string, unknown>>(auth, Prisma.sql`SELECT mi_resolve_diff(${id}::uuid, ${body.resolution}::text, ${body.note ?? null}::text) AS r`);
    const rows = await this.db.tx.$queryRaw<DiffRow[]>(Prisma.sql`
      SELECT d.id::text AS id, d.ord, d.sheet, d.row_no, d.source_ref, d.site_code, d.site_id::text AS site_id, d.region_id, d.master_col, d.header, d.field, d.master_value,
        d.sham_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_by::text AS resolved_by, d.resolved_at
      FROM master_reconciliation_diffs d WHERE d.id = ${id}::uuid`);
    if (!rows[0]) throw problems.notFound();
    return (await this.diffDtos(rows))[0] as Record<string, unknown>;
  }

  // ------------------------------------------------------------------ the original file and the XLSX report
  async downloadFile(auth: AuthContext, id: string): Promise<{ file: StreamableFile; name: string }> {
    const run = await this.getRun(auth, id);
    const k = await this.db.tx.$queryRaw<{ storage_key: string | null }[]>(Prisma.sql`SELECT storage_key FROM master_reconciliation_runs WHERE id = ${id}::uuid`);
    const key = k[0]?.storage_key;
    if (!key) throw problems.notFound('The original file is not stored.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_import.file_download', 'master_reconciliation_run', ${id}::text, NULL,
      ${JSON.stringify({ file_name: run.file_name, file_sha256: run.file_sha256 })}::jsonb, NULL)`);
    const stream = await this.storage.store.get(key);
    return { file: new StreamableFile(stream, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', length: Number(run.file_size) }), name: String(run.file_name) };
  }

  /** Q211: the comparison report as XLSX: site, field, both values, the source (Sheet!row), the reason and the resolution, with the run's file, hash, user and time. */
  async exportReport(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<{ buffer: Buffer; name: string }> {
    const run = await this.getRun(auth, id);
    const rows = await this.db.tx.$queryRaw<DiffRow[]>(Prisma.sql`
      SELECT d.id::text AS id, d.ord, d.sheet, d.row_no, d.source_ref, d.site_code, d.site_id::text AS site_id, d.region_id, d.master_col, d.header, d.field, d.master_value,
        d.sham_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_by::text AS resolved_by, d.resolved_at
      FROM master_reconciliation_diffs d WHERE ${this.diffWhere(id, q)} ORDER BY d.ord LIMIT 200000`);
    const dtos = await this.diffDtos(rows);
    const regions = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Sham PMIS';
    const ws = wb.addWorksheet('Differences');
    ws.columns = [
      { header: 'Site ID', key: 'site', width: 14 }, { header: 'Region', key: 'region', width: 12 }, { header: 'Source (Sheet!row)', key: 'src', width: 16 },
      { header: 'Master column', key: 'col', width: 10 }, { header: 'Field', key: 'field', width: 40 }, { header: 'Workspace field', key: 'pfield', width: 24 },
      { header: 'Master value', key: 'mv', width: 22 }, { header: 'Workspace value', key: 'pv', width: 22 }, { header: 'Kind', key: 'kind', width: 16 },
      { header: 'Reason', key: 'reason', width: 20 }, { header: 'Applicable', key: 'appl', width: 10 }, { header: 'Resolution', key: 'res', width: 16 },
      { header: 'Resolution note', key: 'note', width: 30 }, { header: 'Resolved by', key: 'by', width: 20 }, { header: 'Resolved at', key: 'at', width: 20 },
    ];
    ws.getRow(1).font = { bold: true };
    // values are written as text: nothing from the file can become a formula of the report
    const txt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
    for (const d of dtos) {
      ws.addRow({
        site: txt(d.site_code), region: d.region_id ? regions.get(d.region_id as number) ?? null : null, src: txt(d.source_ref), col: txt(d.master_col), field: txt(d.header),
        pfield: txt(d.field), mv: txt(d.master_value), pv: txt(d.sham_value), kind: txt(d.kind), reason: txt(d.reason), appl: d.applicable ? 'yes' : 'no', res: txt(d.resolution),
        note: txt(d.resolution_note), by: txt((d.resolved_by as { display_name?: string } | null)?.display_name), at: d.resolved_at ? (d.resolved_at as Date).toISOString() : null,
      });
    }
    for (let r = 2; r <= ws.rowCount; r++) ws.getRow(r).eachCell((c) => { if (typeof c.value === 'string') c.value = { richText: [{ text: c.value }] }; });
    ws.autoFilter = { from: 'A1', to: 'O1' };
    // m005 (1410): under the upload policy valid_rows_only the invalid rows the apply left out, each with its reason code (the run's stored result).
    const skippedRows = ((run.outcome as { skipped_rows?: { row_no?: number; key?: string; code?: string; message?: string }[] } | null)?.skipped_rows) ?? [];
    if (skippedRows.length > 0) {
      const sk = wb.addWorksheet('Skipped rows');
      sk.columns = [{ header: 'Source row', key: 'row', width: 12 }, { header: 'Site / key', key: 'key', width: 24 },
        { header: 'Reason code', key: 'code', width: 24 }, { header: 'Reason', key: 'msg', width: 60 }];
      sk.getRow(1).font = { bold: true };
      for (const x of skippedRows) sk.addRow({ row: x.row_no ?? null, key: txt(x.key), code: txt(x.code), msg: txt(x.message) });
      for (let r = 2; r <= sk.rowCount; r++) sk.getRow(r).eachCell((c) => { if (typeof c.value === 'string') c.value = { richText: [{ text: c.value }] }; });
      sk.autoFilter = { from: 'A1', to: 'D1' };
    }
    const info = wb.addWorksheet('Run');
    const by = run.created_by as { display_name?: string; employee_id?: string } | undefined;
    for (const [k, v] of [
      ['Run', run.id], ['File', run.file_name], ['SHA-256', run.file_sha256], ['Size (bytes)', run.file_size], ['Uploaded by', `${by?.display_name ?? ''} ${by?.employee_id ?? ''}`.trim()],
      ['Uploaded at', (run.created_at as Date).toISOString()], ['Status', run.status], ['Applied at', run.applied_at ? (run.applied_at as Date).toISOString() : ''],
      ['Summary', JSON.stringify(run.summary)],
    ] as [string, unknown][]) info.addRow([k, { richText: [{ text: String(v ?? '') }] }]);
    info.getColumn(1).width = 16;
    info.getColumn(2).width = 80;
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_import.export', 'master_reconciliation_run', ${id}::text, NULL,
      ${JSON.stringify({ rows: dtos.length, filters: { kind: oneParam(q, 'kind') ?? null, reason: oneParam(q, 'reason') ?? null, resolution: oneParam(q, 'resolution') ?? null } })}::jsonb, NULL)`);
    void auth;
    return { buffer, name: `master-comparison_${String(run.id).slice(0, 8)}_${new Date().toISOString().slice(0, 10)}.xlsx` };
  }
  // 9555: the held uploads of the ask_authorized_uploader policy. The definer doors check the sides again: the list shows
  // held rows to a decider (mi_can_use) and everyone's own requests; decide is decider-only; withdraw is requester-only.
  async heldList(auth: AuthContext): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ import_held_uploads_json: unknown }[]>`SELECT import_held_uploads_json()`;
    return (rows[0]?.import_held_uploads_json ?? { can_decide: false, items: [] }) as Record<string, unknown>;
  }

  async heldDecide(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const body = parse(z.object({ action: z.enum(['accept', 'reject']), reason: z.string().trim().min(3).max(2000), note: z.string().trim().min(1).max(2000).optional() }), raw);
    const rows = await this.db.tx.$queryRaw<{ import_held_decide: unknown }[]>`SELECT import_held_decide(${id}::uuid, ${body.action}, ${body.reason}, ${body.note ?? null})`;
    if (body.action === 'accept') {
      // The accept applies the held run under the rules of accept_incomplete: the decider opens the run's locked sites
      // through the same door as the applier would have, then the run applies. The unlock right is checked again there.
      const runId = (rows[0]?.import_held_decide as { run_id: string }).run_id;
      const run = await this.getRun(auth, runId);
      await this.locks.openRunSites(auth, runId, `Held upload ${id} accepted, Master import run ${runId}: ${body.reason}`.slice(0, 2000));
      const applied = await this.apply(auth, runId, undefined, { mode: 'submit', reason: body.reason, accept_locked_sites: false });
      return { decision: rows[0]?.import_held_decide, applied };
    }
    return { decision: rows[0]?.import_held_decide };
  }

  async heldWithdraw(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const body = parse(z.object({ reason: z.string().trim().min(3).max(2000) }), raw);
    const rows = await this.db.tx.$queryRaw<{ import_held_withdraw: unknown }[]>`SELECT import_held_withdraw(${id}::uuid, ${body.reason})`;
    return { decision: rows[0]?.import_held_withdraw };
  }

}
