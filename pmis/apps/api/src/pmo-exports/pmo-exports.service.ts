import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createReadStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { newObjectKey } from '../documents/storage.service';
import { addZipBytes, openZipFile } from '../common/zip-file';
import { MailService } from '../mail/mail.service';
import {
  AccessService, DbService, ExportJobService, IdempotencyService,
  RateLimiter, StorageService, SyslogService,
} from '../exports/export-job';
import { MasterExportService, type ExportPartDto } from '../exports/master-export.service';
import { ReportLayoutService } from '../exports/report-layout.service';
import { printLayoutKeyForSection, resolvePrintColumns } from '../exports/report-print-columns';
import { RegistersService } from '../registers/registers.service';
import { SitesService } from '../sites/sites.service';
import { loadPdfEngineConfig } from '../db/pdf-engine-config';
import { PdfService, pdfEngineConfigFromSettings, type PdfEngineConfig } from '../pdf/pdf.service';
import { PART_KEYS, registerLayout, type PartKey, type RegisterSheetColumn, type TplCol } from '../exports/master-layout';
import {
  PMO_EXPORT_FORMAT_DEFS, PMO_EXPORT_FORMATS, PMO_SITE_COLUMNS, PMO_SITE_PACKAGE_SKIP, PMO_TASK_COLUMNS, bulkExportFileName, sitePackageFileName,
  type PmoExportFormat, type PmoPackageColumn, type PmoPackageSection, type PmoPdfOrientation, type PmoSitePackageData,
} from './pmo-export-formats';
import { sitePackageDocxHtml, sitePackageHtml, sitePackagePngHeight, sitePackageXlsx } from './pmo-export-package';

const formatSchema = z.enum(PMO_EXPORT_FORMATS);
const sitePackageSchema = z.object({
  site_id: uuidSchema,
  format: formatSchema.optional(),
  parts: z.array(z.enum(PART_KEYS)).min(1).max(PART_KEYS.length).optional(),
}).strict();
const bulkSchema = z.object({
  site_ids: z.array(uuidSchema).min(1),
  format: formatSchema.optional(),
  parts: z.array(z.enum(PART_KEYS)).min(1).max(PART_KEYS.length).optional(),
}).strict();
// DIRECT-ACT-48: the entered path only chooses among the standard Chromium locations the PDF
// engine honours (pdf.service BINARY_DIRS/BINARY_NAMES); anything else is refused at save and
// test time with this message, never saved as a silently dead activation.
const pdfChromiumPathSchema = z.string().trim().max(300)
  .regex(/^$|^\/(usr\/bin|usr\/local\/bin|snap\/bin|opt\/google\/chrome|opt\/chrome|opt\/chromium)\/(chromium|chromium-browser|google-chrome|google-chrome-stable|chrome|chrome-headless-shell|headless_shell)$/,
    'A standard Chromium location on the server (for example /opt/google/chrome/chrome), or empty to auto-detect.')
  .nullable().optional();

const putSettingsSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  default_format: formatSchema,
  pdf_orientation: z.enum(['portrait', 'landscape']),
  site_row_cap: z.number().int().min(0), // 0 = no limit
  bulk_max_sites: z.number().int().min(0), // 0 = no limit
  include_cover: z.boolean(),
  notify_on_done: z.boolean(),
  // DIRECT-ACT-48 (migration 99975): the PDF engine activation from the screen. Optional on save:
  // an omitted field keeps its current value; an empty path clears the admin-entered path.
  pdf_engine_enabled: z.boolean().optional(),
  pdf_chromium_path: pdfChromiumPathSchema,
  pdf_no_sandbox: z.boolean().optional(),
}).strict();

const pdfTestSchema = z.object({
  pdf_engine_enabled: z.boolean().optional(),
  pdf_chromium_path: pdfChromiumPathSchema,
  pdf_no_sandbox: z.boolean().optional(),
}).strict();

const clearPdfEngineSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

interface PmoSettingsJson {
  default_format: PmoExportFormat;
  pdf_orientation: PmoPdfOrientation;
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
  pdf_engine_enabled: boolean;
  pdf_chromium_path: string | null;
  pdf_no_sandbox: boolean;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

export interface PmoExportSettingsDto {
  default_format: PmoExportFormat;
  pdf_orientation: PmoPdfOrientation;
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
  pdf_engine_enabled: boolean;
  pdf_chromium_path: string | null;
  pdf_no_sandbox: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/** The job row of a PMO export (document_export_jobs, scope.kind = pmo_export; the same job table as the Master export, owner-only RLS). */
interface JobRow {
  id: string;
  requested_by: string;
  scope: PmoScope;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: string | number;
  file_count: number | null;
  size_bytes: bigint | null;
  storage_key: string | null;
  error: string | null;
  created_at: Date;
  finished_at: Date | null;
  expires_at: Date | null;
}
/** What the job does, as stored in document_export_jobs.scope. */
interface PmoScope {
  kind: 'pmo_export';
  export_kind: 'site_package' | 'bulk';
  format: PmoExportFormat;
  parts: PartKey[];
  as_of: string;
  site_id?: string;
  site_code?: string;
  site_ids?: string[];
  /** Sites left out of a bulk export, with the reason: not found, no export grant, or a render that failed. The job never fails for one site. */
  skipped?: { site_id: string; site_code: string | null; reason: string }[];
}
interface SiteRow { id: string; site_code: string; region_id: number }
interface RegisterDef { register_key: string; module_key: string; site_scoped: boolean }
interface ListPage { items: Record<string, unknown>[]; page: { next_cursor: string | null }; counts: { total: number; filtered: number } }

const LIST_PAGE = '200';

/**
 * PMO-10 export (site PDF package + bulk export). The package of one site is a single file in the requested format — pdf, xlsx, docx or png —
 * holding the site's records: its tasks and its registers, read through the same list endpoints the screens use, with the same export grant
 * per part, the same field rules and the same filters the reports apply before aggregation. The bulk export builds one such package per site
 * and zips them. The formats are the report formats (Excel, Word and Picture) and the PDF engine of the Report Center; this service only
 * defines the package and the bulk rules on top of them. The PMO type is a setting and gates nothing here: every format and every setting
 * is available in every type.
 */
@Injectable()
export class PmoExportsService extends ExportJobService {
  constructor(
    db: DbService,
    access: AccessService,
    storage: StorageService,
    idem: IdempotencyService,
    syslog: SyslogService,
    limiter: RateLimiter,
    private readonly mail: MailService,
    private readonly pdf: PdfService,
    private readonly master: MasterExportService,
    private readonly registers: RegistersService,
    private readonly sites: SitesService,
    private readonly layouts: ReportLayoutService,
  ) {
    super(db, access, storage, idem, syslog, limiter, 'pmo_export', 'PmoExports');
  }

  // ------------------------------------------------------------------ settings
  private async settingsDto(j: PmoSettingsJson): Promise<PmoExportSettingsDto> {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...j, updated_by };
  }

  /** GET /settings/pmo-exports: the export formats and rules (migration 9630). Read by every signed-in user. */
  async getSettings(): Promise<PmoExportSettingsDto> {
    const r = await this.db.tx.$queryRaw<{ j: PmoSettingsJson }[]>(Prisma.sql`SELECT pmo_export_settings_json() AS j`);
    return this.settingsDto(r[0]!.j);
  }

  /** PUT /settings/pmo-exports: changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited. */
  async putSettings(ifMatch: string | undefined, raw: unknown): Promise<PmoExportSettingsDto> {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettingsSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmoSettingsJson }[]>(Prisma.sql`SELECT admin_save_pmo_export_settings(${b.default_format}::text, ${b.pdf_orientation}::text,
      ${b.site_row_cap}::int, ${b.bulk_max_sites}::int, ${b.include_cover}::boolean, ${b.notify_on_done}::boolean, ${b.reason}::text, ${version}::int,
      ${b.pdf_engine_enabled ?? null}::boolean, ${b.pdf_chromium_path === undefined ? null : (b.pdf_chromium_path ?? '')}::text, ${b.pdf_no_sandbox ?? null}::boolean) AS j`);
    return this.settingsDto(r[0]!.j);
  }

  /**
   * POST /settings/pmo-exports/pdf-test: test the PDF engine before activating it. Renders one
   * small test page through the same engine and config (the saved settings, or the draft values
   * sent with the test) and answers ok with the byte count, or ok false with the reason. Saves
   * nothing and returns no file and no path.
   */
  async testPdfEngine(raw: unknown): Promise<{ ok: boolean; bytes?: number; detail?: string }> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(pdfTestSchema, raw ?? {});
    const saved = pdfEngineConfigFromSettings(await this.getSettings());
    const config: PdfEngineConfig = {
      enabled: b.pdf_engine_enabled ?? saved.enabled,
      path: b.pdf_chromium_path === undefined ? saved.path : (b.pdf_chromium_path || null),
      noSandbox: b.pdf_no_sandbox ?? saved.noSandbox,
    };
    if (config.enabled === false) return { ok: false, detail: 'The PDF engine is switched off. Activate it in Settings > PMO export, then test again.' };
    if (!this.pdf.available(config)) return { ok: false, detail: 'The PDF engine (Chromium on the server) was not found at the entered path or the usual paths.' };
    try {
      const buf = await this.pdf.renderHtml('<h1>PDF engine test</h1><p>The report PDF engine is active.</p>', { title: 'PDF engine test' }, config);
      return { ok: true, bytes: buf.length };
    } catch {
      return { ok: false, detail: 'The PDF engine could not render the test page. Check the entered path in Settings > PMO export and test again.' };
    }
  }

  /**
   * DELETE /settings/pmo-exports/pdf-engine: clear the PDF engine activation (deactivate, clear
   * the admin-entered path, sandbox back on) through the same audited save door, reason and
   * If-Match required. The other export rules are kept exactly as they are.
   */
  async clearPdfEngine(ifMatch: string | undefined, raw: unknown): Promise<PmoExportSettingsDto> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(clearPdfEngineSchema, raw ?? {});
    const settings = await this.getSettings();
    return this.putSettings(ifMatch, {
      reason: b.reason,
      default_format: settings.default_format,
      pdf_orientation: settings.pdf_orientation,
      site_row_cap: settings.site_row_cap,
      bulk_max_sites: settings.bulk_max_sites,
      include_cover: settings.include_cover,
      notify_on_done: settings.notify_on_done,
      pdf_engine_enabled: false,
      pdf_chromium_path: '',
      pdf_no_sandbox: false,
    });
  }

  // ------------------------------------------------------------------ start
  private async tplColumns(register: string): Promise<TplCol[]> {
    const r = await this.db.tx.$queryRaw<{ cols: TplCol[] | null }[]>(Prisma.sql`SELECT tpl_columns(${register}) AS cols`);
    return r[0]?.cols ?? [];
  }

  /** The layout of a register sheet without the columns whose switch "In the export" is off (0167: a switch that is off only removes a column). */
  private async exportLayout(register: string, siteScoped: boolean): Promise<ReturnType<typeof registerLayout>> {
    const layout = registerLayout(register as PartKey, await this.tplColumns(register), this.registerMaps().get(register), siteScoped);
    const off = new Set((await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`SELECT code FROM register_fields WHERE register_key = ${register} AND NOT in_export`)).map((r) => r.code));
    return off.size === 0 ? layout : { ...layout, columns: layout.columns.filter((c) => !(c.source === 'field' && c.code && off.has(c.code))) };
  }

  /** The site the caller asks for: the row, or a 404 when it does not exist or is not visible to the caller. */
  private async siteRow(siteId: string): Promise<SiteRow> {
    const found = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`SELECT id::text AS id, site_code, region_id FROM sites WHERE id = ${siteId}::uuid`);
    if (!found[0]) throw problems.notFound('The site does not exist or is not visible to you.');
    return found[0];
  }

  /** The exportable parts of a site: site-scoped parts the caller may export in the site's region, minus the parts a site package leaves out. */
  private async exportableParts(auth: AuthContext, site: SiteRow, wanted?: PartKey[]): Promise<{ parts: PartKey[]; denied: PartKey[] }> {
    const cat = (await this.master.parts(auth, { include_columns: 'true' })).items as ExportPartDto[];
    const defs = new Map((await this.db.tx.$queryRaw<RegisterDef[]>(Prisma.sql`SELECT register_key, module_key, site_scoped FROM register_definitions WHERE is_active AND enabled`)).map((d) => [d.register_key, d]));
    const offered = new Set(cat.map((p) => p.key));
    const regionsCache = new Map<string, number[] | null>();
    const regionsOf = async (module: string): Promise<number[] | null> => {
      if (!regionsCache.has(module)) regionsCache.set(module, await this.access.regions(module, 'export'));
      return regionsCache.get(module) ?? null;
    };
    const moduleOf = (key: PartKey): string => (key === 'project_status' ? 'dashboard' : (defs.get(key)?.module_key ?? 'sites'));
    const siteScoped = (key: PartKey): boolean => key === 'sites' || key === 'tasks' || (defs.get(key)?.site_scoped ?? false);
    const candidates = wanted ?? [...offered].filter((k) => siteScoped(k) && !(PMO_SITE_PACKAGE_SKIP as readonly string[]).includes(k));
    const parts: PartKey[] = [];
    const denied: PartKey[] = [];
    for (const k of candidates) {
      if (!offered.has(k) || !siteScoped(k) || (PMO_SITE_PACKAGE_SKIP as readonly string[]).includes(k)) { denied.push(k); continue; }
      const regs = await regionsOf(moduleOf(k));
      if (regs !== null && !regs.includes(site.region_id)) { denied.push(k); continue; }
      parts.push(k);
    }
    return { parts, denied };
  }

  /** POST /pmo/exports/site-package: one site, one package in the requested format (202, the file is built after the response). */
  async startSitePackage(auth: AuthContext, raw: unknown, idemKey: string | undefined, onStarted: (go: () => void) => void): Promise<Record<string, unknown>> {
    await this.rateLimit(auth);
    const body = parse(sitePackageSchema, raw ?? {});
    if (body.parts && new Set(body.parts).size !== body.parts.length) throw problems.validation([{ path: '/parts', code: 'duplicate', message: 'A part is listed twice.' }]);
    const settings = await this.getSettings();
    const site = await this.siteRow(body.site_id);
    const { parts, denied } = await this.exportableParts(auth, site, body.parts);
    if (body.parts && denied.length) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You may not export these parts for this site.', errors: denied.map((k) => ({ path: `/parts/${k}`, code: 'export_denied', message: 'You need the export grant on this part in the region of the site.' })) });
    }
    if (parts.length === 0) throw problems.forbidden('action_forbidden', 'You hold the export grant on no part of this site.');
    const format: PmoExportFormat = body.format ?? settings.default_format;
    if (format === 'pdf' || format === 'png') await this.requirePdfEngine(settings);
    const scope: PmoScope = { kind: 'pmo_export', export_kind: 'site_package', format, parts, as_of: await this.today(), site_id: site.id, site_code: site.site_code };
    return this.idem.run(auth.user.id, 'startPmoSitePackage', idemKey, body, async () => {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_job_create(${JSON.stringify(scope)}::jsonb)::text AS id`);
      const id = (r[0] as { id: string }).id;
      await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('pmo_export.start', 'pmo_export', ${id}::text, NULL,
        ${JSON.stringify({ kind: 'site_package', format, parts, site_id: site.id, site_code: site.site_code, as_of: scope.as_of })}::jsonb, NULL)`);
      onStarted(() => this.schedule(id, auth, scope));
      return { id, kind: 'pmo_export', export_kind: 'site_package', format, site_id: site.id, site_code: site.site_code, status: 'queued', progress: 0, result_file_id: null, created_at: new Date(), finished_at: null };
    });
  }

  /** POST /pmo/exports/bulk: many sites at once, one package per site in a zip (202, built after the response). */
  async startBulk(auth: AuthContext, raw: unknown, idemKey: string | undefined, onStarted: (go: () => void) => void): Promise<Record<string, unknown>> {
    await this.rateLimit(auth);
    const settings = await this.getSettings();
    const body = parse(bulkSchema, raw ?? {});
    if (new Set(body.site_ids).size !== body.site_ids.length) throw problems.validation([{ path: '/site_ids', code: 'duplicate', message: 'A site is listed twice.' }]);
    if (settings.bulk_max_sites > 0 && body.site_ids.length > settings.bulk_max_sites) throw problems.validation([{ path: '/site_ids', code: 'too_many', message: `At most ${settings.bulk_max_sites} sites in one bulk export.` }]);
    if (body.parts && new Set(body.parts).size !== body.parts.length) throw problems.validation([{ path: '/parts', code: 'duplicate', message: 'A part is listed twice.' }]);
    const format: PmoExportFormat = body.format ?? settings.default_format;
    if (format === 'pdf' || format === 'png') await this.requirePdfEngine(settings);
    const found = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`SELECT id::text AS id, site_code, region_id FROM sites WHERE id = ANY(${body.site_ids}::uuid[])`);
    if (found.length === 0) throw problems.notFound('The sites do not exist or are not visible to you.');
    const skipped: { site_id: string; site_code: string | null; reason: string }[] = [];
    for (const id of body.site_ids) if (!found.some((s) => s.id === id)) skipped.push({ site_id: id, site_code: null, reason: 'not_found_or_not_visible' });
    const siteIds: string[] = [];
    for (const site of found) {
      const { parts } = await this.exportableParts(auth, site, body.parts);
      if (parts.length === 0) skipped.push({ site_id: site.id, site_code: site.site_code, reason: 'no_export_grant' });
      else siteIds.push(site.id);
    }
    if (siteIds.length === 0) throw problems.forbidden('action_forbidden', 'You hold the export grant on no part of these sites.');
    const scope: PmoScope = { kind: 'pmo_export', export_kind: 'bulk', format, parts: body.parts ?? [], as_of: await this.today(), site_ids: siteIds, skipped: skipped.length ? skipped : undefined };
    return this.idem.run(auth.user.id, 'startPmoBulkExport', idemKey, body, async () => {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_job_create(${JSON.stringify(scope)}::jsonb)::text AS id`);
      const id = (r[0] as { id: string }).id;
      await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('pmo_export.start', 'pmo_export', ${id}::text, NULL,
        ${JSON.stringify({ kind: 'bulk', format, parts: scope.parts, site_ids: siteIds, skipped: scope.skipped ?? [], as_of: scope.as_of })}::jsonb, NULL)`);
      onStarted(() => this.schedule(id, auth, scope));
      return { id, kind: 'pmo_export', export_kind: 'bulk', format, site_ids: siteIds, skipped: scope.skipped ?? [], status: 'queued', progress: 0, result_file_id: null, created_at: new Date(), finished_at: null };
    });
  }

  /** The PDF engine must be activated in Settings > PMO export for the pdf and png formats (DIRECT-ACT-48). */
  private async requirePdfEngine(settings: PmoExportSettingsDto): Promise<void> {
    if (settings.pdf_engine_enabled === false) {
      throw new ProblemException(503, 'internal_error', { detail: 'The PDF engine is switched off. A System Admin can activate it in Settings > PMO export.' });
    }
    if (!this.pdf.available(pdfEngineConfigFromSettings(settings))) {
      throw new ProblemException(503, 'internal_error', { detail: 'The PDF engine (Chromium on the server) was not found. A System Admin can enter its path, test it and activate it in Settings > PMO export.' });
    }
  }

  // ------------------------------------------------------------------ list and download
  protected jobDto(j: JobRow): Record<string, unknown> {
    const expired = j.status === 'done' && j.expires_at !== null && j.expires_at.getTime() < Date.now();
    return {
      id: j.id,
      kind: 'pmo_export',
      export_kind: j.scope.export_kind,
      format: j.scope.format,
      parts: j.scope.parts ?? [],
      ...(j.scope.site_id ? { site_id: j.scope.site_id, site_code: j.scope.site_code ?? null } : {}),
      ...(j.scope.site_ids ? { site_ids: j.scope.site_ids, skipped: j.scope.skipped ?? [] } : {}),
      job_id: j.id,
      created_at: j.created_at,
      status: expired ? 'expired' : j.status,
      as_of: j.scope.as_of,
      ...this.jobDtoTail(j),
    };
  }

  /** GET /pmo/exports/{id}/download: the requester's own finished file only (anyone else: 404), audited before the first byte. */
  async download(auth: AuthContext, rawId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const j = await this.ownedJob<JobRow>(auth, rawId);
    const name = j.scope.export_kind === 'bulk' ? bulkExportFileName(j.created_at) : sitePackageFileName(j.scope.site_code ?? 'site', j.created_at, j.scope.format);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('pmo_export.download', 'pmo_export', ${j.id}::text, NULL,
      ${JSON.stringify({ export_id: j.id, download_name: name, kind: j.scope.export_kind, format: j.scope.format, site_id: j.scope.site_id ?? null, site_ids: j.scope.site_ids ?? null, row_count: j.file_count, size_bytes: j.size_bytes === null ? null : Number(j.size_bytes) })}::jsonb, NULL)`);
    const mime = j.scope.export_kind === 'bulk' ? 'application/zip' : PMO_EXPORT_FORMAT_DEFS[j.scope.format].mime;
    return this.downloadFile(j, name, mime);
  }

  // ------------------------------------------------------------------ the worker
  private schedule(id: string, auth: AuthContext, scope: PmoScope): void {
    this.scheduleWork(id, 'pmo export', () => this.work(id, auth, scope));
  }

  private async work(id: string, auth: AuthContext, scope: PmoScope): Promise<void> {
    await new Promise((r) => setTimeout(r, 25)); // the request transaction that created the job commits first
    const tmp = join(tmpdir(), `workspace-pmo-export-${id}.${scope.export_kind === 'bulk' ? 'zip' : 'bin'}`);
    let key: string | null = null;
    let settings: PmoExportSettingsDto | null = null;
    let notifyOnDone = false;
    try {
      await this.inContext(auth, () => this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'running', 0, NULL, NULL, NULL, NULL)`));
      const result = await this.inContext(auth, async () => {
        settings = await this.getSettings().catch(() => null);
        notifyOnDone = settings?.notify_on_done ?? false;
        const rowCap = settings?.site_row_cap ? settings.site_row_cap : Number.POSITIVE_INFINITY; // 0/unset = no limit
        if (scope.export_kind === 'bulk') {
          const b = await this.buildBulk(id, auth, scope, rowCap, settings, tmp);
          return { count: b.count, audit: b.audit };
        }
        const site = await this.siteRow(scope.site_id as string);
        const data = await this.buildSitePackage(auth, scope, site, rowCap, (done, total) => this.progress(id, auth, done / Math.max(1, total)));
        const buf = await this.renderPackage(data, scope.format, settings);
        await fs.writeFile(tmp, buf);
        return { count: data.sections.reduce((n, s) => n + s.rows.length, 0), audit: { kind: 'site_package', format: scope.format, parts: scope.parts, site_id: site.id, site_code: site.site_code, row_count: data.sections.reduce((n, s) => n + s.rows.length, 0), sections: data.sections.map((s) => ({ part: s.key, rows: s.rows.length, total: s.total, capped: s.capped })) } };
      }, 600_000);
      const size = (await fs.stat(tmp)).size;
      key = newObjectKey('exports');
      // generated by Workspace from database values only: stored encrypted, not sent to the virus scanner (Q195, as the log exports)
      await this.storage.store.putStream(key, createReadStream(tmp), size);
      await this.inContext(auth, () => this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'done', 1, ${result.count}::int, ${size}::bigint, ${key}::text, NULL)`));
      await this.inContext(auth, () => this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('pmo_export.done', 'pmo_export', ${id}::text, NULL,
        ${JSON.stringify({ ...result.audit, size_bytes: size })}::jsonb, NULL)`));
      if (scope.export_kind === 'bulk' && notifyOnDone) {
        await this.inContext(auth, () => this.notifyOwner(auth, id, `PMO bulk export (${result.count} packages)`, true, result.count, null)).catch(() => undefined);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      if (key) await this.storage.store.remove(key).catch(() => undefined);
      await this.inContext(auth, () => this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'failed', NULL, NULL, NULL, NULL, ${msg.slice(0, 300)}::text)`)).catch(() => undefined);
      if (scope.export_kind === 'bulk' && notifyOnDone) {
        await this.inContext(auth, () => this.notifyOwner(auth, id, 'PMO bulk export', false, 0, msg)).catch(() => undefined);
      }
      await this.syslog.write('error', 'pmo export failed', { job_id: id, error: msg });
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  /** The mail of a finished bulk export (0659 pattern): plain text, English and Arabic, no file attached and no data in it, only the outcome and the link to Exports. Never throws. */
  private async notifyOwner(auth: AuthContext, id: string, name: string, ok: boolean, count: number, error: string | null): Promise<void> {
    await this.db.tx.$executeRaw`SAVEPOINT sham_pmo_export_mail`;
    try {
      const nm = name.replace(/[\r\n]+/g, ' ').slice(0, 80);
      const en = ok ? `Your bulk export "${nm}" is ready (${count} site packages). Open Exports to download it: {{app_url}}/templates?tab=exports` : `Your bulk export "${nm}" failed: ${error ?? 'unknown error'}. Open Exports to see it: {{app_url}}/templates?tab=exports`;
      const ar = ok ? `التصدير الجماعي "${nm}" جاهز (${count} حزم مواقع). افتح التصدير لتنزيله: {{app_url}}/templates?tab=exports` : `فشل التصدير الجماعي "${nm}": ${error ?? 'خطأ غير معروف'}. افتح التصدير للاطلاع عليه: {{app_url}}/templates?tab=exports`;
      await this.mail.sendToUser(auth.user.id, { kind: 'export_ready', subject: ok ? `Workspace: bulk export ready, ${nm}` : `Workspace: bulk export failed, ${nm}`, text: `${en}\n\n${ar}`, dedupKey: `export_ready:${id}` });
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_pmo_export_mail`;
    } catch {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_pmo_export_mail`;
    }
  }

  /** One site package in the requested format: the PDF engine renders the HTML (pdf, png), a workbook holds the rows (xlsx), a Word document holds the HTML (docx). */
  private async renderPackage(data: PmoSitePackageData, format: PmoExportFormat, settings: PmoExportSettingsDto | null): Promise<Buffer> {
    const includeCover = settings?.include_cover ?? true;
    const html = sitePackageHtml(data, includeCover);
    // The one central activation: the settings already loaded, or a fresh central read when they
    // could not be loaded, so a switched-off engine or an admin-entered path is never bypassed
    // by defaults. A failed central read fails the job closed.
    if (format === 'pdf' || format === 'png') {
      const config = settings ? pdfEngineConfigFromSettings(settings) : await loadPdfEngineConfig(this.db);
      if (format === 'pdf') return this.pdf.renderHtml(html, { orientation: settings?.pdf_orientation ?? 'portrait', title: `Site package — ${data.site_code}` }, config);
      return this.pdf.renderPng(html, { title: `Site package — ${data.site_code}`, height: sitePackagePngHeight(data) }, config);
    }
    if (format === 'xlsx') return sitePackageXlsx(data, includeCover);
    return Buffer.from(sitePackageDocxHtml(data, includeCover), 'utf8');
  }

  /**
   * The bulk export: one package per site, streamed into the zip file on disk site by site
   * (addZipBytes per rendered package, released before the next site), with a README that lists
   * what each package holds and which sites were left out and why. No count cap: the async job
   * pages through every requested site and reports progress per site; the finished zip is then
   * streamed to storage and to the download, never held whole in memory.
   */
  private async buildBulk(id: string, auth: AuthContext, scope: PmoScope, rowCap: number, settings: PmoExportSettingsDto | null, tmp: string): Promise<{ count: number; audit: Record<string, unknown> }> {
    const { zip, finish } = openZipFile(tmp);
    const counts: { site_code: string; rows: number; sections: { part: string; rows: number; total: number; capped: boolean }[] }[] = [];
    const skipped: { site_id: string; site_code: string | null; reason: string }[] = [...(scope.skipped ?? [])];
    const siteIds = scope.site_ids ?? [];
    let done = 0;
    for (const siteId of siteIds) {
      try {
        const site = await this.siteRow(siteId);
        const { parts } = await this.exportableParts(auth, site, scope.parts.length ? scope.parts : undefined);
        if (parts.length === 0) {
          skipped.push({ site_id: siteId, site_code: site.site_code, reason: 'no_export_grant' });
        } else {
          const data = await this.buildSitePackage(auth, { ...scope, parts }, site, rowCap, () => Promise.resolve());
          const buf = await this.renderPackage(data, scope.format, settings);
          await addZipBytes(zip, sitePackageFileName(site.site_code, new Date(), scope.format), new Uint8Array(buf));
          counts.push({ site_code: site.site_code, rows: data.sections.reduce((n, s) => n + s.rows.length, 0), sections: data.sections.map((s) => ({ part: s.key, rows: s.rows.length, total: s.total, capped: s.capped })) });
        }
      } catch (e) {
        const site = (await this.db.tx.$queryRaw<{ site_code: string }[]>(Prisma.sql`SELECT site_code FROM sites WHERE id = ${siteId}::uuid`).catch(() => []))[0];
        skipped.push({ site_id: siteId, site_code: site?.site_code ?? null, reason: `render_failed: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]?.slice(0, 120) ?? 'failed'}` });
      }
      done++;
      await this.progress(id, auth, done / Math.max(1, siteIds.length));
    }
    if (counts.length === 0) {
      await finish().catch(() => undefined);
      throw new Error('Every site was skipped: no package was built.');
    }
    const me = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
    const readme = [
      `PMO bulk export: ${counts.length} site package(s) in ${scope.format}`,
      `Generated at: ${new Date().toISOString()}`,
      `Generated by: ${`${me[0]?.display_name ?? ''} ${me[0]?.employee_id?.trim() ?? ''}`.trim()}`,
      'Content: one package per site, only the parts you may export for that site, and only the columns you may read. Voided records are left out.',
      ...counts.map((c) => `${c.site_code}: ${c.rows} rows (${c.sections.map((s) => `${s.part} ${s.rows}${s.capped ? ` of ${s.total}, full list: GET /registers/${s.part}/records` : ''}`).join(', ')})`),
      ...(skipped.length ? ['Skipped sites:', ...skipped.map((s) => `${s.site_code ?? s.site_id}: ${s.reason}`)] : ['Skipped sites: none.']),
    ].join('\r\n') + '\r\n';
    await addZipBytes(zip, 'README.txt', new TextEncoder().encode(readme));
    await finish();
    return { count: counts.length, audit: { kind: 'bulk', format: scope.format, parts: scope.parts, site_ids: siteIds, skipped, sites: counts } };
  }

  /**
   * The package of one site: the site's own row, its tasks, and its registers — the same rows the reports show the caller (same scope,
   * same permissions and filters applied before aggregation). The parts are re-authorized here, at build time in the requester's
   * context (export grant per part, the site's region, the field rules of each register list), so a grant or membership revoked
   * since the start leaves the part out of the file. The requester's own saved print layout then shapes each section's columns.
   */
  private async buildSitePackage(auth: AuthContext, scope: PmoScope, site: SiteRow, rowCap: number, onSection: (done: number, total: number) => Promise<void>): Promise<PmoSitePackageData> {
    const regionNames = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));
    const region = regionNames.get(site.region_id) ?? null;
    const me = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
    const cat = (await this.master.parts(auth, { include_columns: 'true' })).items as ExportPartDto[];
    const byKey = new Map(cat.map((p) => [p.key, p]));
    const defs = new Map((await this.db.tx.$queryRaw<RegisterDef[]>(Prisma.sql`SELECT register_key, module_key, site_scoped FROM register_definitions WHERE is_active AND enabled`)).map((d) => [d.register_key, d]));
    // Re-authorize the requested parts at the output moment: a part whose
    // export grant or region the caller lost since the start is left out,
    // for the single package exactly as the bulk export already did.
    const { parts: allowedParts } = await this.exportableParts(auth, site, scope.parts);
    const sections: PmoPackageSection[] = [];
    const total = 1 + allowedParts.length;
    let done = 0;
    const tick = async () => { done++; await onSection(done, total); };
    sections.push({
      key: 'sites', label_en: 'Site', label_ar: 'الموقع',
      columns: Object.entries(PMO_SITE_COLUMNS).map(([code, [en, ar]]) => ({ code, label_en: en, label_ar: ar })),
      rows: [{ site_code: site.site_code, region }], total: 1, capped: false,
    });
    await tick();
    for (const key of allowedParts) {
      if (key === 'sites') { await tick(); continue; }
      const part = byKey.get(key);
      if (!part) { await tick(); continue; }
      if (key === 'tasks') sections.push(await this.tasksSection(auth, site, part, rowCap));
      else {
        const def = defs.get(key);
        if (!def) { await tick(); continue; }
        sections.push(await this.registerSection(auth, site, part, def, regionNames, rowCap));
      }
      await tick();
    }
    // R1-4 print consumer: the requester's own saved print_columns shape
    // each section of the file — selection, order and width 40..600 — in
    // every format, because pdf/png/docx/xlsx render these same sections.
    // The layout is read now, in the requester context, after the parts,
    // regions and field rules above were re-authorized; the resolver only
    // picks among the columns already offered to this caller for this site
    // (the allowlist), so it can never add a column, widen the site scope,
    // or pull another project's data in. Null, absent or corrupt prints
    // like the screen.
    for (const section of sections) {
      const saved = await this.layouts.printColumnsFor(printLayoutKeyForSection(section.key));
      section.columns = resolvePrintColumns(saved, section.columns);
    }
    return {
      site_id: site.id, site_code: site.site_code, region, as_of: scope.as_of,
      generated_at: new Date().toISOString(), generated_by: `${`${me[0]?.display_name ?? ''} ${me[0]?.employee_id?.trim() ?? ''}`.trim()}`,
      sections,
    };
  }

  /** The tasks of a site: GET /sites/{id}/tasks with the same query (stage, stream, view, F3 filter), the fixed task columns. */
  private async tasksSection(auth: AuthContext, site: SiteRow, part: ExportPartDto, rowCap: number): Promise<PmoPackageSection> {
    const columns: PmoPackageColumn[] = Object.entries(PMO_TASK_COLUMNS).map(([code, [en, ar]]) => ({ code, label_en: en, label_ar: ar }));
    const regs = await this.access.regions('sites', 'export');
    const res = (await this.sites.tasks(auth, site.id, {})) as { stages: { code: string; tasks: Record<string, unknown>[] }[] };
    const rows: Record<string, unknown>[] = [];
    let total = 0;
    for (const st of res.stages ?? []) {
      for (const t of st.tasks ?? []) {
        if (regs !== null && !regs.includes(Number(t.region_id))) continue;
        // Cancelled (or voided) tasks are not exportable: they are neither
        // written nor counted in the section total.
        if (t.state === 'cancelled' || t.state === 'voided') continue;
        total++;
        if (rows.length >= rowCap) continue;
        const sla = (t.sla ?? {}) as Record<string, unknown>;
        const bic = (t.ball_in_court ?? null) as { holders?: { label?: string; employee_id?: string | null }[] } | null;
        rows.push({
          site_code: t.site_code, task_code: t.task_code, task_name: t.name_en, stage: t.stage_code, task_state: t.state,
          holder: (bic?.holders ?? []).map((h) => [h.label, h.employee_id].filter(Boolean).join(' ')).join('; '),
          due_date: sla.due_date ?? null, sla_status: sla.colour ?? null, approved_at: t.approved_date ?? t.approved_at ?? null,
        });
      }
    }
    return { key: 'tasks', label_en: part.label_en, label_ar: part.label_ar, columns, rows, total, capped: rows.length === rowCap && total > rowCap };
  }

  /** One register of a site: the current records the register list shows the caller (visibility, field rules, F3 filter), limited to the export regions. */
  private async registerSection(auth: AuthContext, site: SiteRow, part: ExportPartDto, def: RegisterDef, regionNames: Map<number, string>, rowCap: number): Promise<PmoPackageSection> {
    const regs = await this.access.regions(def.module_key, 'export');
    const layout = await this.exportLayout(part.key, def.site_scoped);
    const byCode = new Map(layout.columns.map((c) => [c.code, c]));
    const columns: PmoPackageColumn[] = (part.columns ?? []).map((c) => ({ code: c.code, label_en: c.label_en, label_ar: c.label_ar }));
    const rows: Record<string, unknown>[] = [];
    let total = 0;
    let cursor: string | null = null;
    for (;;) {
      const page = (await this.registers.listRecords(auth, part.key, { site_id: site.id, limit: LIST_PAGE, ...(cursor ? { cursor } : {}) })) as unknown as ListPage;
      for (const it of page.items) {
        // The total counts only what is actually exportable for this caller:
        // voided records and records outside the export regions are neither
        // written nor counted (counts.filtered includes both).
        if (it.state === 'voided') continue;
        const region = it.region_id === null || it.region_id === undefined ? null : Number(it.region_id);
        if (regs !== null && region !== null && !regs.includes(region)) continue;
        total++;
        if (rows.length >= rowCap) continue;
        const data = (it.data ?? {}) as Record<string, unknown>;
        const cust = (it.custom ?? {}) as Record<string, unknown>;
        const row: Record<string, unknown> = {};
        let no = rows.length + 1;
        for (const col of columns) {
          const lc: RegisterSheetColumn | undefined = byCode.get(col.code);
          if (lc?.personal) { row[col.code] = null; continue; } // Q469: personal columns are never loaded
          if (lc) {
            switch (lc.source) {
              case 'row_no': row[col.code] = no++; break;
              case 'site': row[col.code] = it.site_code ?? null; break;
              case 'region': row[col.code] = region === null ? null : (regionNames.get(region) ?? region); break;
              case 'record_type': row[col.code] = it.record_type ?? null; break;
              case 'state': row[col.code] = it.state ?? null; break;
              case 'record_id': row[col.code] = data.record_id ?? data.record_no ?? it.entity_id ?? null; break;
              case 'custom': row[col.code] = col.code ? (cust[col.code.replace(/^cf:/, '')] ?? cust[col.code] ?? null) : null; break;
              case 'field': row[col.code] = col.code ? (data[col.code] ?? null) : null; break;
              default: row[col.code] = null;
            }
          } else if (col.code === 'site_code') row[col.code] = it.site_code ?? null;
          else if (col.code === 'region') row[col.code] = region === null ? null : (regionNames.get(region) ?? region);
          else if (col.code === 'record_type') row[col.code] = it.record_type ?? null;
          else if (col.code === 'state') row[col.code] = it.state ?? null;
          else row[col.code] = data[col.code] ?? null;
        }
        rows.push(row);
      }
      cursor = page.page.next_cursor;
      // Keep paging past the row cap so the total stays the exportable count.
      if (!cursor) break;
    }
    return { key: part.key, label_en: part.label_en, label_ar: part.label_ar, columns, rows, total, capped: rows.length === rowCap && total > rowCap };
  }
}
