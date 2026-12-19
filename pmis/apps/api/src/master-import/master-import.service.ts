import { Injectable, StreamableFile } from '@nestjs/common';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { Prisma } from '../generated/prisma/client';
import { createExcelWorkbook, readStoredExcelSurfaceWorkbook, storeExcelSurfaceWorkbook, writeExcelWorkbookBuffer } from '../excel/excel-gateway';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { sha256Hex } from '../common/sha256';
import { ProblemException } from '../common/problem';
import { DoorService } from '../platform/db-door';
import { DbService } from '../db/db.service';
import { StorageService } from '../documents/storage.service';
import { SiteLocksService } from '../sites/site-locks.service';
import { TaskViewService } from '../documents/task-view.service';
import { ImportJobsService } from '../templates/import-jobs.service';
import { uploadAsyncRows } from '../templates/import.service';
import { TPL_SHEET } from '../common/template-sheets';
import type { UploadedFile } from '../imports/upload.interceptor';
import { extractGuardedWorkbook } from '../imports/import-runner';
import { excelAuditContext } from '../imports/excel-security';
import { OoxmlWorkbook, SheetCell, masterHeaders } from './ooxml-reader';
import { readFreeLayout } from './free-layout';
import { RegisterSheets, RegisterTemplate, loadRegisterMaps, withHeaderAliases, readRegisterSheets, registerSheetNames } from './register-sheets';
import { limit } from '../common/ops-limits';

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
  // 0155 (owner request 2026-11-25, Q350): create the sites of the file that are not in Sham EPM first (a System Admin, or the holder of both L1 and L2 of
  // the Matrix row site_creation), then enter their task dates and register rows
  create_sites: z.boolean().optional(),
}).strict().superRefine((b, ctx) => {
  if (b.historical_load?.approve_directly && b.mode !== 'submit') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mode'], message: 'Approving directly is for the submit mode of the historical load.' });
  }
  if (b.historical_load?.reapply && !b.historical_load.approve_directly) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['historical_load', 'approve_directly'], message: 'Re-applying a file that was already applied is done with the direct approval.' });
  }
});
const resolveBody = z.object({ resolution: z.enum(['open', 'pmis_correct', 'master_correct', 'fixed', 'ignored']), note: z.string().max(1000).optional() }).strict();

/** 12621 (decision 397): the mandatory PMO linkage of a reconciliation run, on the screen's own
 * table master_reconciliation_runs. All five fields are required together; a run without the
 * full linkage cannot be created through the upload and cannot be applied. */
export const pmoLinkageBody = z.object({
  project_ref: z.string().trim().min(1).max(200),
  plan_item_ref: z.string().trim().min(1).max(200),
  pmo_request_ref: z.string().trim().min(1).max(200),
  responsible_ref: z.string().trim().min(1).max(200),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'due_date is YYYY-MM-DD.'),
}).strict();
export type PmoLinkage = z.infer<typeof pmoLinkageBody>;

interface RunRow {
  id: string; file_name: string; file_sha256: string; file_size: bigint; status: string; structure: Record<string, unknown>; summary: Record<string, unknown>;
  created_by: string; created_at: Date; applied_by: string | null; applied_at: Date | null; apply_reason: string | null; apply_mode: string | null; group_id: string | null;
  outcome: Record<string, unknown> | null; version: number; has_file: boolean; ts: string; progress: Record<string, unknown> | null; staging: Record<string, unknown> | null;
  applying: Record<string, unknown> | null;
  applied_before_id: string | null; applied_before_at: Date | null;
  project_ref: string | null; plan_item_ref: string | null; pmo_request_ref: string | null; responsible_ref: string | null; due_date: string | null;
}

/** 0155: who may use the option "Create the sites that are not in Sham EPM from the Master" (mcs_offer, decided by the database). */
interface CreateSitesOffer { allowed: boolean; admin: boolean; regions: number[]; reason: string | null }

interface DiffRow {
  id: string; ord: number; sheet: string; row_no: number | null; source_ref: string | null; site_code: string | null; site_id: string | null; region_id: number | null;
  master_col: string | null; header: string | null; field: string | null; master_value: string | null; sham_value: string | null; kind: string; reason: string; applicable: boolean;
  resolution: string; resolution_note: string | null; resolved_by: string | null; resolved_at: Date | null;
}


@Injectable()
export class MasterImportService extends DoorService {
  constructor(
    db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly syslog: SyslogService,
    private readonly limiter: RateLimiter,
    private readonly storage: StorageService,
    private readonly view: TaskViewService,
    private readonly jobs: ImportJobsService,
    private readonly locks: SiteLocksService,
    private readonly filters: FilterCatalogService,
  ) {
    super(db);
  }

  /** The upload policy in force (imports.upload_policy, migration 0492): enforce or accept_incomplete; anything else reads as enforce. */
  private async uploadPolicy(): Promise<'enforce' | 'accept_incomplete'> {
    const r = await this.db.tx.$queryRaw<{ p: string }[]>(Prisma.sql`SELECT imports_upload_policy_json() ->> 'policy' AS p`);
    return r[0]?.p === 'accept_incomplete' ? 'accept_incomplete' : 'enforce';
  }

  private async canUse(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT mi_can_use() AS ok`);
    return r[0]?.ok === true;
  }

  private async requireUse(): Promise<void> {
    if (!(await this.canUse())) throw this.problems.forbidden('action_forbidden', 'The legacy Master import is for a System Admin or a delegate of templates administer.');
  }

  private async reject(auth: AuthContext, requestId: string | undefined, reason: LegacyRejectReason | string, detail: string, ctx: Record<string, unknown>): Promise<never> {
    const audit = excelAuditContext('rejected', { reason, detail, ...ctx });
    if (audit) await this.syslog.write('warn', `legacy Master import rejected: ${reason}`, audit, auth.user.id, requestId, 'master-import');
    throw new ProblemException(422, 'template_rejected', { detail, extra: { reason }, commit: true });
  }

  /** The import rate limit (0913 S-3), checked before an upload preview and before an apply. */
  private async rateLimit(auth: AuthContext): Promise<void> {
    const perMinute = limit('rate.import_per_minute');
    if (perMinute > 0) {
      const wait = await this.limiter.hit(`import:${auth.user.id}`, perMinute);
      if (wait > 0) {
        const audit = excelAuditContext('rejected', { reason: 'rate_limited', limit: perMinute });
        if (audit) await this.syslog.write('warn', 'import_rate_limited', audit, auth.user.id);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many imports were started in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
  }

  // ------------------------------------------------------------------ upload (preview)
  async upload(auth: AuthContext, file: UploadedFile | undefined, requestId: string | undefined, linkageRaw?: unknown): Promise<Record<string, unknown>> {
    await this.rateLimit(auth);
    await this.requireUse();
    const linkage = this.parseBody(pmoLinkageBody, linkageRaw ?? {});
    if (!file || file.size === 0) throw this.problems.validation([{ path: '/file', code: 'required', message: 'Send the Site Master as the form field "file".' }]);
    const sha = sha256Hex(file.buffer);
    const ctx: Record<string, unknown> = { file_name: file.originalname.slice(0, 200), size: file.size, sha256: sha };
    // One import runner (10900): the shared guarded extraction — guard, rewrite and the only parse
    // inside the isolated reader (item 6); the Master view is built from that extraction.
    const extracted = await extractGuardedWorkbook(file, (code, detail) => this.reject(auth, requestId, code, detail, ctx), {
      guardFallback: 'The file is not accepted.',
      gate: { userId: auth.user.id, source: 'master-import' },
      onGateVerdict: (v) => { ctx.scan_status = v.scan_status; },
      extract: { sheets: ['Master', 'Setting'], maxRow: Math.max(limit('master_import.max_rows') + 10, 2000), maxCol: 400 },
    });
    const wb = new OoxmlWorkbook(extracted.read);
    if (wb.sheetNames.includes(TPL_SHEET)) {
      return this.reject(auth, requestId, 'is_pmis_template', 'This file is a template issued by Sham EPM (it has the _tpl sheet): upload it on the Templates page. The legacy path is for the real Master only.', ctx);
    }
    if (!wb.sheetNames.includes('Master')) {
      // DI-6 free-layout reader: name the tables this file actually holds, so
      // the refusal tells the sender what was found instead of a bare no.
      const free = await readFreeLayout(file.originalname, file.buffer);
      const found = free.ok
        ? free.sheets.flatMap((s) => s.tables.map((tb) => `${s.name} row ${tb.header_row} (${tb.columns.length} columns, ${tb.rows.length} rows)`))
        : [];
      return this.reject(auth, requestId, 'not_a_master',
        found.length > 0
          ? `The file has no Master sheet. Free-layout tables found: ${found.join('; ')}. Upload it through the free-layout intake, or send the Site Master.`
          : 'The file has no Master sheet and no readable free-layout table. Send the Site Master.',
        ctx);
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
    const key = await storeExcelSurfaceWorkbook(this.storage.store, 'master-import', file.buffer, 'uploaded');
    // 0083: a Master with more data rows than imports.async_rows is compared in the background: the identification and structure checks and the run
    // (status staging) now, the rows chunk by chunk under the same person's signed context (ImportJobsService, imp_upload_step)
    // (the rows that name a site count: a formula or numbering row of an empty Master is compared in no time)
    const siteCol = headers.find((h) => /(^|\/\s*)Site ID$/i.test(h.header.trim()))?.col ?? 'B';
    const siteRows = rows.filter((r) => { const c = r.cells[siteCol]; return !!c && !c.f && String(c.v ?? '').trim() !== ''; }).length;
    if (siteRows > (await this.asyncRows())) return this.startStaging(auth, requestId, ctx, file, sha, key, wb.sheetNames, headers, rows, staff, linkage);
    const staged = await this.stageSavepoint(auth, requestId, ctx, key, async () => {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT mi_stage_run(${file.originalname.slice(0, 200)}::text, ${sha}::text, ${file.size}::bigint, ${key}::text, ${JSON.stringify(wb.sheetNames)}::jsonb,
          ${JSON.stringify(headers)}::jsonb, ${JSON.stringify(rows)}::jsonb, ${JSON.stringify(staff)}::jsonb)::text AS id`);
      return (r[0] as { id: string }).id;
    });
    if ('rejected' in staged) return staged.rejected;
    await this.writeLinkage(auth, staged.value, linkage);
    return this.getRun(auth, staged.value);
  }

  /**
   * One staging door under the mi_stage savepoint: on error the stored
   * original is removed, the savepoint rolled back, and a
   * template_rejected answer becomes the reject screen, exactly as
   * both staging paths did inline. Returns the door value, or the
   * reject result (the caller tells them apart by shape).
   */
  private async stageSavepoint<T>(
    auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, key: string,
    run: () => Promise<T>,
  ): Promise<{ value: T } | { rejected: Record<string, unknown> }> {
    await this.db.tx.$executeRaw`SAVEPOINT mi_stage`;
    try {
      const value = await run();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT mi_stage`;
      return { value };
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      const p = e instanceof ProblemException ? e : this.mapError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT mi_stage`;
      if (p.code === 'template_rejected') {
        const reason = String((p.opts.extra as { reason?: string } | undefined)?.reason ?? 'not_a_master');
        return { rejected: await this.reject(auth, requestId, reason, p.opts.detail ?? 'The file is not the Site Master.', ctx) };
      }
      throw p;
    }
  }

  /** 0083: as the template uploads (uploadAsyncRows). */
  private asyncRows(): Promise<number> {
    return uploadAsyncRows(this.db);
  }

  private async startStaging(
    auth: AuthContext, requestId: string | undefined, ctx: Record<string, unknown>, file: UploadedFile, sha: string, key: string, sheets: string[], headers: unknown,
    rows: unknown[], staff: unknown[], linkage: PmoLinkage,
  ): Promise<Record<string, unknown>> {
    const until = await this.stepUp.validUntil(auth);
    const staged = await this.stageSavepoint(auth, requestId, ctx, key, async () => {
      const r = await this.db.tx.$queryRaw<{ r: { run_id: string; upload_id: string } }[]>(Prisma.sql`
        SELECT mi_stage_start(${file.originalname.slice(0, 200)}::text, ${sha}::text, ${file.size}::bigint, ${key}::text, ${JSON.stringify(sheets)}::jsonb,
          ${JSON.stringify(headers)}::jsonb, ${JSON.stringify(rows)}::jsonb, ${JSON.stringify(staff)}::jsonb, ${until}::timestamptz) AS r`);
      return (r[0] as { r: { run_id: string; upload_id: string } }).r;
    });
    if ('rejected' in staged) return staged.rejected;
    await this.writeLinkage(auth, staged.value.run_id, linkage);
    this.jobs.kick(staged.value.upload_id);
    return { ...(await this.getRun(auth, staged.value.run_id)), accepted: true };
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

  /** 12621: write the mandatory linkage through the database door (mi_can_use re-checked there), audited. */
  private async writeLinkage(auth: AuthContext, runId: string, linkage: PmoLinkage): Promise<void> {
    await this.call<Record<string, unknown>>(auth, Prisma.sql`
      SELECT mi_set_run_linkage(${runId}::uuid, ${linkage.project_ref}::text, ${linkage.plan_item_ref}::text,
        ${linkage.pmo_request_ref}::text, ${linkage.responsible_ref}::text, ${linkage.due_date}::date) AS r`);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_import.linkage_set', 'master_reconciliation_run', ${runId}::text, NULL,
      ${JSON.stringify(linkage)}::jsonb, NULL)`);
  }

  /** PATCH /master-import/runs/:id/linkage: set or correct the mandatory linkage (legacy runs included). */
  async setLinkage(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireUse();
    if (!this.isUuid(id)) throw this.problems.notFound();
    const linkage = this.parseBody(pmoLinkageBody, raw);
    await this.getRun(auth, id);
    await this.writeLinkage(auth, id, linkage);
    return this.getRun(auth, id);
  }

  // ------------------------------------------------------------------ reads
  private runSelect(where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Prisma.Sql {
    return Prisma.sql`
      SELECT r.id::text AS id, r.file_name, r.file_sha256, r.file_size, r.status, r.structure, r.summary, r.created_by::text AS created_by, r.created_at,
        r.applied_by::text AS applied_by, r.applied_at, r.apply_reason, r.apply_mode, r.group_id::text AS group_id, r.outcome, r.version, r.storage_key IS NOT NULL AS has_file,
        r.project_ref, r.plan_item_ref, r.pmo_request_ref, r.responsible_ref, r.due_date::text AS due_date,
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
      // 0155: whether the caller may create the sites of the file that are not in Sham EPM (the reason when not)
      create_sites_offer: offer,
      // 12621: the mandatory PMO linkage (null only on a run that predates it; such a run cannot be applied)
      project_ref: r.project_ref, plan_item_ref: r.plan_item_ref, pmo_request_ref: r.pmo_request_ref,
      responsible_ref: r.responsible_ref, due_date: r.due_date,
    }));
  }

  async getRun(_auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    await this.requireUse();
    if (!this.isUuid(id)) throw this.problems.notFound();
    const rows = await this.db.tx.$queryRaw<RunRow[]>(this.runSelect(Prisma.sql`r.id = ${id}::uuid`));
    if (!rows[0]) throw this.problems.notFound('The import run does not exist.');
    return (await this.runDtos(rows))[0] as Record<string, unknown>;
  }

  async listRuns(_auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.requireUse();
    const { limit, cursor } = this.pageOf(q, 2);
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    // 12621: filter the one central register by its mandatory linkage (project perspective = project_ref)
    for (const k of ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref'] as const) {
      const v = this.param(q, k);
      if (v !== undefined) conds.push(Prisma.sql`r.${Prisma.raw(k)} = ${v.slice(0, 200)}`);
    }
    const due = this.param(q, 'due_date');
    if (due !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw this.problems.validation([{ path: '/due_date', code: 'invalid', message: 'due_date is YYYY-MM-DD.' }]);
      conds.push(Prisma.sql`r.due_date = ${due}::date`);
    }
    if (cursor) conds.push(Prisma.sql`(r.created_at, r.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    const rows = await this.db.tx.$queryRaw<RunRow[]>(this.runSelect(Prisma.join(conds, ' AND '), Prisma.sql`ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1}`));
    const page = rows.slice(0, limit);
    return { items: await this.runDtos(page), page: { limit, next_cursor: this.nextCursorOf(rows, limit, (last) => [last.ts, last.id]) } };
  }

  private diffWhere(id: string, q: Record<string, unknown>): Prisma.Sql {
    const conds: Prisma.Sql[] = [Prisma.sql`d.run_id = ${id}::uuid`];
    const kind = this.param(q, 'kind');
    if (kind !== undefined) {
      if (!DIFF_KINDS.includes(kind)) throw this.problems.validation([{ path: '/kind', code: 'invalid', message: `kind is one of ${DIFF_KINDS.join(', ')}.` }]);
      conds.push(Prisma.sql`d.kind = ${kind}`);
    }
    const res = this.param(q, 'resolution');
    if (res !== undefined) {
      if (!RESOLUTIONS.includes(res)) throw this.problems.validation([{ path: '/resolution', code: 'invalid', message: `resolution is one of ${RESOLUTIONS.join(', ')}.` }]);
      conds.push(Prisma.sql`d.resolution = ${res}`);
    }
    const reason = this.param(q, 'reason');
    if (reason !== undefined) {
      if (!/^[a-z_]{2,40}$/.test(reason)) throw this.problems.validation([{ path: '/reason', code: 'invalid', message: 'reason is a code.' }]);
      conds.push(Prisma.sql`d.reason = ${reason}`);
    }
    const site = this.param(q, 'site_code');
    if (site !== undefined) conds.push(Prisma.sql`upper(d.site_code) = upper(${site.slice(0, 60)})`);
    return Prisma.join(conds, ' AND ');
  }

  /** The + Filter tree of the screen master-diffs, ANDed with the run id and the simple filters of diffWhere (it only narrows). */
  private async diffAdv(q: Record<string, unknown>): Promise<Prisma.Sql> {
    const adv = await this.filters.fromQuery('master-diffs', q);
    return adv ? Prisma.sql`AND (${adv})` : Prisma.empty;
  }

  async listDiffs(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.getRun(auth, id);
    const { limit, cursor } = this.pageOf(q, 1);
    if (cursor && !/^[0-9]{1,9}$/.test(cursor[0] as string)) throw this.problems.badRequest('The cursor is not valid.');
    const rows = await this.db.tx.$queryRaw<DiffRow[]>(Prisma.sql`
      SELECT d.id::text AS id, d.ord, d.sheet, d.row_no, d.source_ref, d.site_code, d.site_id::text AS site_id, d.region_id, d.master_col, d.header, d.field, d.master_value,
        d.sham_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_by::text AS resolved_by, d.resolved_at
      FROM master_reconciliation_diffs d WHERE ${this.diffWhere(id, q)} ${await this.diffAdv(q)} ${cursor ? Prisma.sql`AND d.ord > ${Number(cursor[0])}::int` : Prisma.empty}
      ORDER BY d.ord LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    return { items: await this.diffDtos(page), page: { limit, next_cursor: this.nextCursorOf(rows, limit, (last) => [String(last.ord)]) } };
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
      const p = e instanceof ProblemException ? e : this.mapError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT mi_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
  }

  async apply(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    await this.rateLimit(auth);
    const version = this.versionOf(ifMatch);
    const body = this.parseBody(applyBody, raw);
    const run = await this.getRun(auth, id);
    // 12621: no apply without the full mandatory PMO linkage (legacy runs set it via PATCH linkage first)
    if (!run.project_ref || !run.plan_item_ref || !run.pmo_request_ref || !run.responsible_ref || !run.due_date) {
      throw this.problems.validation([{ path: '/project_ref', code: 'pmo_linkage_required', message: 'Set the PMO linkage (project, plan item, unified request, responsible, due date) before applying this run.' }]);
    }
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
      if (!a[0]?.ok) throw this.problems.forbidden('action_forbidden', 'Only a System Admin can accept a batch without documents (historical load).');
      await this.stepUp.require(auth);
    }
    if (body.create_sites) {
      // 0155: a System Admin, or the holder of both L1 and L2 of the Matrix row site_creation, then a step-up; the database checks both again, and every row
      const offer = await this.createSitesOffer();
      if (!offer.allowed) throw this.problems.forbidden('action_forbidden', offer.reason ?? 'You may not create sites from the Master.');
      await this.stepUp.require(auth);
    }
    // D49 part 3 (0492): the upload policy of Settings > Data > Imports. enforce (default) changes nothing. accept_incomplete opens the sites of the file first,
    // through the switch of the screens (unlock right of each region, reason, step-up, audit per site), so the data enters in any order and an approval that bypasses
    // a lock is flagged. The historical load opens its sites itself. The sites a create_sites apply creates are not in the file yet and keep their locks.
    if (!body.historical_load && (await this.uploadPolicy()) === 'accept_incomplete') {
      await this.locks.openRunSites(auth, id, `Upload policy accept incomplete, Master import run ${id}: ${body.reason}`.slice(0, 2000));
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
    const buf = await readStoredExcelSurfaceWorkbook(this.storage.store, 'master-import', key);
    if (sha256Hex(buf) !== sha) {
      await this.syslog.write('warn', 'legacy Master import: the stored file does not match its run', { run_id: id }, auth.user.id, undefined, 'master-import');
      throw new ProblemException(409, 'invalid_transition', { detail: 'The stored file does not match this run: upload the Master again.' });
    }
    const aliasRows = await this.db.tx.$queryRaw<{ register: string; template_header: string; label: string }[]>(Prisma.sql`
      SELECT register, template_header, label FROM register_header_aliases WHERE is_active ORDER BY register, label`);
    const maps = withHeaderAliases(loadRegisterMaps(), aliasRows);
    const tpl = await this.db.tx.$queryRaw<RegisterTemplate[]>(Prisma.sql`
      SELECT d.template_id, d.register_key, v.version, v.columns FROM template_definitions d JOIN template_versions v ON v.template_def_id = d.id AND v.is_current
      WHERE d.kind = 'register' AND d.is_active AND d.template_id = ANY(${maps.map((m) => m.template_id)}::text[])`);
    // Item 3: the stored file is read again here, so it passes the virus-scan gate again before the
    // isolated reader extracts it — a file stored while the scanner was down (fail_open /
    // pending_rescan) is never re-read unscanned, and the parse itself stays in that reader
    // (item 6). skipRateLimit: applying a run is not a new upload and must not consume the
    // upload allowance.
    const maxRows = limit('register_import.max_rows');
    const extracted = await extractGuardedWorkbook({ originalname: fileName, buffer: buf }, (code, detail, gateCtx?: Record<string, unknown>) =>
      this.reject(auth, undefined, code, detail, { run_id: id, file_name: fileName.slice(0, 200), ...(gateCtx ?? {}) }), {
      guardFallback: 'The file is not accepted.',
      gate: { userId: auth.user.id, source: 'master-import', skipRateLimit: true },
      extract: {
        sheets: registerSheetNames(maps),
        maxRow: Math.max(...maps.map((m) => m.first_data_row + maxRows + 1), 1),
        maxCol: 400,
      },
    });
    const wb = new OoxmlWorkbook(extracted.read);
    return { file_sha256: sha, ...readRegisterSheets(wb, maps, new Map(tpl.map((t) => [t.template_id, t])), maxRows) };
  }

  async resolve(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireUse();
    if (!this.isUuid(id)) throw this.problems.notFound();
    const body = this.parseBody(resolveBody, raw);
    await this.call<Record<string, unknown>>(auth, Prisma.sql`SELECT mi_resolve_diff(${id}::uuid, ${body.resolution}::text, ${body.note ?? null}::text) AS r`);
    const rows = await this.db.tx.$queryRaw<DiffRow[]>(Prisma.sql`
      SELECT d.id::text AS id, d.ord, d.sheet, d.row_no, d.source_ref, d.site_code, d.site_id::text AS site_id, d.region_id, d.master_col, d.header, d.field, d.master_value,
        d.sham_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_by::text AS resolved_by, d.resolved_at
      FROM master_reconciliation_diffs d WHERE d.id = ${id}::uuid`);
    if (!rows[0]) throw this.problems.notFound();
    return (await this.diffDtos(rows))[0] as Record<string, unknown>;
  }

  // ------------------------------------------------------------------ the original file and the XLSX report
  async downloadFile(auth: AuthContext, id: string): Promise<{ file: StreamableFile; name: string }> {
    const run = await this.getRun(auth, id);
    const k = await this.db.tx.$queryRaw<{ storage_key: string | null }[]>(Prisma.sql`SELECT storage_key FROM master_reconciliation_runs WHERE id = ${id}::uuid`);
    const key = k[0]?.storage_key;
    if (!key) throw this.problems.notFound('The original file is not stored.');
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
      FROM master_reconciliation_diffs d WHERE ${this.diffWhere(id, q)} ${await this.diffAdv(q)} ORDER BY d.ord LIMIT 200000`);
    const dtos = await this.diffDtos(rows);
    const regions = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));
    const wb = createExcelWorkbook('master-import');
    wb.creator = 'Sham EPM';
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
    const info = wb.addWorksheet('Run');
    const by = run.created_by as { display_name?: string; employee_id?: string } | undefined;
    for (const [k, v] of [
      ['Run', run.id], ['File', run.file_name], ['SHA-256', run.file_sha256], ['Size (bytes)', run.file_size], ['Uploaded by', `${by?.display_name ?? ''} ${by?.employee_id ?? ''}`.trim()],
      ['Uploaded at', (run.created_at as Date).toISOString()], ['Status', run.status], ['Applied at', run.applied_at ? (run.applied_at as Date).toISOString() : ''],
      ['Summary', JSON.stringify(run.summary)],
      ['Project', run.project_ref], ['Plan item', run.plan_item_ref], ['PMO request', run.pmo_request_ref],
      ['Responsible', run.responsible_ref], ['Due date', run.due_date],
    ] as [string, unknown][]) info.addRow([k, { richText: [{ text: String(v ?? '') }] }]);
    info.getColumn(1).width = 16;
    info.getColumn(2).width = 80;
    const buffer = await writeExcelWorkbookBuffer('master-import', wb);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_import.export', 'master_reconciliation_run', ${id}::text, NULL,
      ${JSON.stringify({ rows: dtos.length, filters: { kind: this.param(q, 'kind') ?? null, reason: this.param(q, 'reason') ?? null, resolution: this.param(q, 'resolution') ?? null } })}::jsonb, NULL)`);
    void auth;
    return { buffer, name: `master-comparison_${String(run.id).slice(0, 8)}_${new Date().toISOString().slice(0, 10)}.xlsx` };
  }
}
