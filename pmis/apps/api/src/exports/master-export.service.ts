import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import {
  AccessService, DbService, ExportJobService, IdempotencyService,
  RateLimiter, StorageService, SyslogService,
} from './export-job';
import { limit } from '../common/ops-limits';
import { excelSecuritySettings } from '../imports/excel-security';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { csvCell } from '../dashboard/dashboard.service';
import { ProjectStatusService } from '../dashboard/project-status.service';
import { storeExcelSurfaceWorkbookStream } from '../excel/excel-gateway';
import { MailService } from '../mail/mail.service';
import { PushService } from '../push/push.service';
import type { RegisterMap } from '../master-import/register-sheets';
import { RegistersService } from '../registers/registers.service';
import { SitesService } from '../sites/sites.service';
import { escapeHtml, PdfService } from '../pdf/pdf.service';
import { WeeklyPackService, type PackFormat } from './weekly-pack.service';
import { ExportTotals } from './export-totals';
import {
  BLANK_MASTER_OWNER, MASTER_FIRST_DATA_ROW, MASTER_SHEET, MASTER_SHEET_PARTS, NON_REGISTER, PART_KEYS, PART_LABELS, columnPart, masterHeaderRows, padMasterColumns, partSheet,
  registerLayout, SheetWriter, workbookWriter, type MasterColumn, type PartKey, type RegisterSheetColumn, type TplCol,
} from './master-layout';

const CODE = /^(cf:)?[a-z][a-z0-9_]{1,60}$/;
const viewSchema = z.object({
  source: z.enum(PART_KEYS),
  filters: z.record(z.string(), z.unknown()),
  columns: z.array(z.string().regex(CODE)).min(1).max(400),
  sort: z.string().max(100).optional(),
  /** C3-4 (0.15.10425): append the totals block (scope line + sum/average/count/min/max) under the exported rows. */
  include_totals: z.boolean().optional(),
}).strict();
const bodySchema = z.object({
  parts: z.array(z.enum(PART_KEYS)).max(PART_KEYS.length).optional(),
  view: viewSchema.optional(),
  regions: z.array(z.number().int().min(1).max(99)).min(1).optional(),
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** D5 (0.15.461): the site pack of one site: one workbook per part in a zip, only what the caller may export and read. */
  site_pack: z.object({ site_id: uuidSchema, parts: z.array(z.enum(PART_KEYS)).min(1).max(PART_KEYS.length).optional() }).strict().optional(),
  // dashboard item 7 (0.15.861): the executive weekly pack, one file; exclusive with parts and view.
  // DIRECT-ACT-46: format also applies to a Master/view export (the saved delivery format drives generation).
  pack: z.literal('weekly').optional(),
  format: z.enum(['xlsx', 'pdf', 'csv']).optional(),
}).strict();
type Body = z.infer<typeof bodySchema>;
type View = z.infer<typeof viewSchema>;

export interface ExportColumnDto { code: string; label_en: string; label_ar: string; master_column: string | null; custom?: boolean; default_visible?: boolean }
export interface ExportPartDto { key: PartKey; label_en: string; label_ar: string; master_sheet: string; columns?: ExportColumnDto[] }

/** The job row of a Master export (document_export_jobs, scope.kind = master_export; migration 0038: owner-only RLS, writes through doc_job_*). */
interface JobRow {
  id: string;
  requested_by: string;
  scope: Scope;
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
interface Scope {
  kind: 'master_export';
  export_kind: 'full' | 'partial' | 'view' | 'site_pack' | 'pack';
  parts: PartKey[];
  view: View | null;
  regions: number[] | null;
  as_of: string;
  /** site_pack: the site and its code (for the file name). */
  site_id?: string;
  site_code?: string;
  /** export_kind pack: the file form. */
  pack_format?: PackFormat;
  /** Master/view export: the file form when not xlsx (DIRECT-ACT-46 delivery format). */
  format?: PackFormat;
}

interface PartInfo { key: PartKey; label_en: string; label_ar: string; module: string; register: string | null; site_scoped: boolean; map: RegisterMap | undefined }
interface SheetCount { sheet: string; part: string; rows: number }

/** Parts a site pack leaves out: project-wide, or part of the Master sheet (a site pack has the site's Master row, its tasks and its registers). */
const SITE_PACK_SKIP: PartKey[] = ['project_status', 'dismantle'];
const MASTER_ROW_BATCH = 200;
const LIST_PAGE = '200';
const SITE_FIXED: Record<string, { ord: number | null; en: string; ar: string }> = {
  site_code: { ord: 2, en: 'Site ID', ar: 'رمز الموقع' },
  site_name: { ord: 4, en: 'Site Name', ar: 'اسم الموقع' },
  region: { ord: 5, en: 'Region', ar: 'المنطقة' },
  scenario: { ord: 26, en: 'Delivery Scenario', ar: 'سيناريو التسليم' },
  overall_status: { ord: 182, en: 'Overall Status', ar: 'الحالة العامة' },
  current_stage: { ord: null, en: 'Current Stage', ar: 'المرحلة الحالية' },
};
const TASK_COLUMNS: Record<string, [string, string]> = {
  site_code: ['Site ID', 'رمز الموقع'], task_code: ['Task Code', 'رمز المهمة'], task_name: ['Task', 'المهمة'], stage: ['Stage', 'المرحلة'],
  task_state: ['State', 'الحالة'], holder: ['Holder', 'المسؤول'], due_date: ['Due Date', 'تاريخ الاستحقاق'], sla_status: ['SLA', 'SLA'], approved_at: ['Approved', 'تاريخ الاعتماد'],
};
const REG_FIXED: Record<string, [string, string]> = { site_code: ['Site ID', 'رمز الموقع'], region: ['Region', 'المنطقة'], record_type: ['Record Type', 'نوع السجل'], state: ['State', 'الحالة'] };
const PS_COLUMNS: Record<string, [string, string]> = {
  activity_code: ['Activity', 'النشاط'], activity_name: ['Activity Name', 'اسم النشاط'], weight: ['Weight (%)', 'الوزن (%)'], progress_pct: ['Progress (%)', 'الإنجاز (%)'], planned_pct: ['Planned (%)', 'المخطط (%)'],
};
/** Filters the export passes to a list endpoint must be plain query values; paging is the export's own. */
const NOT_A_FILTER = new Set(['limit', 'cursor', 'offset']);

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const letterCode = (letter: string) => `m_${letter.toLowerCase()}`;

/**
 * Master-format export (contract 0.2.2, 0.2.3, 0.2.5, 0.15.34; owner-answers-2026-11-04.md "Full project export to a Master file, on demand"). The request checks the `export`
 * grant per part (B3) and records a job; the workbook is written after the response, outside the request transaction, by a worker that runs with the
 * requester's own verified context (so row-level security and the read paths limit the content exactly as they limit the screens), streams the file to a
 * temporary file with the Excel gateway streaming writer (master-layout, item 9) and stores it in object storage, encrypted. The caller downloads it for 7 days. Start, completion and
 * every download are audited with the parts, the filters and the row counts.
 */
/** Who a finished scheduled export is delivered to (FT-16, migration 4251): the owner mail when `mail` is on, plus the schedule's delivery list. */
export interface ExportNotify {
  name: string;
  scheduleId?: string;
  /** DIRECT-ACT-46 (9994): which run delivers, for the per-recipient results log. */
  trigger?: 'scheduled' | 'test';
  mail?: boolean;
  /** Extra e-mail recipients (the same outcome mail as the owner, no file attached). */
  emails?: string[];
  /** Extra user recipients (the same outcome mail, to their registered address). */
  user_ids?: string[];
  /** When true, each user recipient also gets the in-app notice, which the web-push worker sends to their browsers. */
  push?: boolean;
}

/** One captured sheet of a Master/view export rendered as CSV or PDF instead of a workbook. */
export interface CapturedSheet { name: string; rows: Map<number, unknown[]> }

/**
 * A workbook-shaped sink for writeBook: SheetWriter only needs addWorksheet/getRow/getCell/commit, so the exact
 * same sheet-building code (grants, regions, personal-column blanking) feeds xlsx, csv and pdf alike.
 */
function captureWorkbook(): { wb: ReturnType<typeof workbookWriter>; sheets: CapturedSheet[] } {
  const sheets: CapturedSheet[] = [];
  const wb = {
    addWorksheet(name: string) {
      const sheet: CapturedSheet = { name, rows: new Map() };
      sheets.push(sheet);
      return {
        getRow(n: number) {
          const values: unknown[] = [];
          sheet.rows.set(n, values);
          return {
            font: undefined as unknown,
            getCell(i: number) {
              return {
                numFmt: undefined as string | undefined,
                set value(v: unknown) { values[i - 1] = v; },
                get value(): unknown { return values[i - 1]; },
              };
            },
            commit(): void { /* captured in memory */ },
          };
        },
        commit: async (): Promise<void> => { /* captured in memory */ },
      };
    },
    commit: async (): Promise<void> => { /* captured in memory */ },
  };
  return { wb: wb as unknown as ReturnType<typeof workbookWriter>, sheets };
}

const sheetRows = (sheet: CapturedSheet): unknown[][] => {
  const max = sheet.rows.size ? Math.max(...sheet.rows.keys()) : 0;
  return Array.from({ length: max }, (_, i) => {
    const row = [...(sheet.rows.get(i + 1) ?? [])];
    while (row.length && (row[row.length - 1] === null || row[row.length - 1] === undefined)) row.pop();
    return row;
  });
};
const csvValue = (v: unknown): unknown => (v instanceof Date ? v.toISOString().slice(0, 10) : v);

/** Captured sheets as one CSV file: a lone data sheet stands alone; several sheets stand under their names, Export Info last. */
export function sheetsToCsv(sheets: CapturedSheet[]): string {
  const data = sheets.filter((x) => x.name !== 'Export Info');
  const info = sheets.filter((x) => x.name === 'Export Info');
  const sections: unknown[][][] = data.map((x) => (data.length === 1 ? sheetRows(x) : [[x.name], ...sheetRows(x)]));
  for (const x of info) sections.push([[x.name], ...sheetRows(x)]);
  const text = sections.map((rows) => rows.map((r) => r.map((c) => csvCell(csvValue(c))).join(',')).join('\r\n')).join('\r\n\r\n');
  return `\uFEFF${text}\r\n`;
}

/** Captured sheets as one HTML page for the PDF engine: one table per sheet, every value escaped. */
function sheetsToHtml(sheets: CapturedSheet[]): string {
  const sections = sheets.map((x) => {
    const rows = sheetRows(x).map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(csvValue(c))}</td>`).join('')}</tr>`).join('');
    return `<h2>${escapeHtml(x.name)}</h2><table><tbody>${rows}</tbody></table>`;
  });
  return `<style>body{font-family:sans-serif;font-size:8pt}h2{font-size:11pt;margin:12px 0 4px}table{border-collapse:collapse}td{border:1px solid #bbb;padding:2px 4px;vertical-align:top}</style>${sections.join('')}`;
}

@Injectable()
export class MasterExportService extends ExportJobService {
  constructor(
    db: DbService,
    access: AccessService,
    storage: StorageService,
    idem: IdempotencyService,
    syslog: SyslogService,
    limiter: RateLimiter,
    private readonly sites: SitesService,
    private readonly registers: RegistersService,
    private readonly projectStatus: ProjectStatusService,
    private readonly mail: MailService,
    private readonly push: PushService,
    private readonly pack: WeeklyPackService,
    private readonly pdf: PdfService,
  ) {
    super(db, access, storage, idem, syslog, limiter, 'master_export', 'MasterExport');
  }

  // ------------------------------------------------------------------ parts and their columns
  /** Every part of the Master export, in dialog order (the five registers with no Master columns write their own sheet: contract 0.15.310). */
  private async catalogue(): Promise<PartInfo[]> {
    const defs = new Map((await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string; site_scoped: boolean }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key, site_scoped FROM register_definitions WHERE is_active AND enabled`)).map((d) => [d.register_key, d]));
    const out: PartInfo[] = [];
    for (const key of PART_KEYS) {
      const fixed = PART_LABELS[key];
      if (fixed) {
        out.push({ key, label_en: fixed[0], label_ar: fixed[1], module: key === 'project_status' ? 'dashboard' : 'sites', register: null, site_scoped: true, map: undefined });
        continue;
      }
      const d = defs.get(key);
      if (!d) continue;
      out.push({ key, label_en: d.name_en, label_ar: d.name_ar ?? d.name_en, module: d.module_key, register: key, site_scoped: d.site_scoped, map: this.registerMaps().get(key) });
    }
    return out;
  }

  /** The parts the caller may not export in any region: their Master columns are not offered in a view export. */
  private async blockedParts(): Promise<Set<PartKey>> {
    const cat = await this.catalogue();
    const out = new Set<PartKey>(PART_KEYS.filter((k) => !cat.some((p) => p.key === k)));
    for (const p of cat) {
      const r = await this.exportRegions(p);
      if (r !== null && r.length === 0) out.add(p.key);
    }
    return out;
  }

  /** The regions in which the caller may export a part (B3): null = all, [] = none. */
  private exportRegions(p: PartInfo): Promise<number[] | null> {
    return this.access.regions(p.module, 'export');
  }

  private async masterColumns(): Promise<MasterColumn[]> {
    return this.db.tx.$queryRaw<MasterColumn[]>(Prisma.sql`
      SELECT ord, letter, group_top, group_mid, NULLIF(name, '') AS name, header, owner FROM master_columns WHERE is_active ORDER BY ord`);
  }

  private async milestoneLetters(): Promise<Set<string>> {
    const r = await this.db.tx.$queryRaw<{ l: string }[]>(Prisma.sql`
      SELECT DISTINCT master_export_column AS l FROM stage_definitions WHERE master_export_column IS NOT NULL
      UNION SELECT DISTINCT master_export_column FROM phase_gate_rules WHERE master_export_column IS NOT NULL`);
    return new Set(r.map((x) => x.l));
  }

  /** Site custom fields that carry a Master export column and that the caller may read (field-level rules; System Admin sees all). */
  private async siteCustomFields(auth: AuthContext): Promise<{ code: string; label_en: string; label_ar: string | null; letter: string }[]> {
    return this.db.tx.$queryRaw(Prisma.sql`
      SELECT fd.code, fd.label_en, fd.label_ar, fd.master_export_column AS letter FROM field_definitions fd
      WHERE fd.entity_type = 'site' AND fd.is_active AND fd.master_export_column IS NOT NULL
        AND coalesce(app_resolve_field_access(${auth.user.id}::uuid, fd.id)::text, 'edit') <> 'hidden'
      ORDER BY length(fd.master_export_column), fd.master_export_column, fd.code`);
  }

  private async tplColumns(register: string): Promise<TplCol[]> {
    const r = await this.db.tx.$queryRaw<{ cols: TplCol[] | null }[]>(Prisma.sql`SELECT tpl_columns(${register}) AS cols`);
    return r[0]?.cols ?? [];
  }

  /** 0167: the layout of a register sheet without the columns whose switch "In the export" is off (a switch that is off only removes a column; it never adds one). */
  private async exportLayout(p: PartInfo): Promise<ReturnType<typeof registerLayout>> {
    const layout = registerLayout(p.key, await this.tplColumns(p.register as string), p.map, p.site_scoped);
    const off = new Set((await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`SELECT code FROM register_fields WHERE register_key = ${p.register as string} AND NOT in_export`)).map((r) => r.code));
    return off.size === 0 ? layout : { ...layout, columns: layout.columns.filter((c) => !(c.source === 'field' && c.code && off.has(c.code))) };
  }

  /** The stable column codes of a part (GET /exports/parts?include_columns=true and the check of ExportView.columns). */
  private async columnsOf(auth: AuthContext, p: PartInfo, cols?: MasterColumn[], ms?: Set<string>): Promise<ExportColumnDto[]> {
    if (p.key === 'tasks') return Object.entries(TASK_COLUMNS).map(([code, [en, ar]]) => ({ code, label_en: en, label_ar: ar, master_column: null, default_visible: true }));
    if (p.key === 'project_status') return Object.entries(PS_COLUMNS).map(([code, [en, ar]]) => ({ code, label_en: en, label_ar: ar, master_column: null, default_visible: true }));
    if (p.key === 'sites' || p.key === 'milestones') {
      const mcols = cols ?? (await this.masterColumns());
      const byOrd = new Map(mcols.map((c) => [c.ord, c]));
      const letters = ms ?? (await this.milestoneLetters());
      const out: ExportColumnDto[] = [];
      const fixed = p.key === 'sites' ? Object.entries(SITE_FIXED) : [['site_code', SITE_FIXED.site_code!] as const];
      for (const [code, f] of fixed) out.push({ code, label_en: f.en, label_ar: f.ar, master_column: f.ord ? (byOrd.get(f.ord)?.letter ?? null) : null, default_visible: true });
      const blocked = await this.blockedParts();
      for (const c of mcols) {
        if (p.key === 'milestones' && !letters.has(c.letter)) continue;
        const own = columnPart(c, letters);
        if (own !== 'all' && blocked.has(own)) continue; // a column of another part needs that part's export grant
        out.push({ code: letterCode(c.letter), label_en: c.header, label_ar: c.header, master_column: c.letter, default_visible: false });
      }
      if (p.key === 'sites') {
        for (const f of await this.siteCustomFields(auth)) out.push({ code: `cf:${f.code}`, label_en: f.label_en, label_ar: f.label_ar ?? f.label_en, master_column: f.letter, custom: true, default_visible: false });
      }
      return out.filter((c) => CODE.test(c.code));
    }
    const out: ExportColumnDto[] = Object.entries(REG_FIXED).map(([code, [en, ar]]) => ({ code, label_en: en, label_ar: ar, master_column: null, default_visible: true }));
    const layout = await this.exportLayout(p);
    for (const c of layout.columns) {
      if ((c.source !== 'field' && c.source !== 'custom') || !c.code || !CODE.test(c.code) || out.some((x) => x.code === c.code)) continue;
      out.push({ code: c.code, label_en: c.header, label_ar: c.header, master_column: null, custom: c.source === 'custom', default_visible: true });
    }
    return out;
  }

  /** GET /exports/parts: only the parts for which the caller holds the export grant in at least one region (B3); a System Admin sees all. */
  async parts(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: ExportPartDto[] }> {
    const withCols = q.include_columns === 'true' || q.include_columns === true;
    const items: ExportPartDto[] = [];
    const cols = withCols ? await this.masterColumns() : undefined;
    const ms = withCols ? await this.milestoneLetters() : undefined;
    for (const p of await this.catalogue()) {
      const r = await this.exportRegions(p);
      if (r !== null && r.length === 0) continue;
      const dto: ExportPartDto = { key: p.key, label_en: p.label_en, label_ar: p.label_ar, master_sheet: p.key === 'dismantle' ? MASTER_SHEET : partSheet(p.key, p.map) };
      if (withCols) dto.columns = await this.columnsOf(auth, p, cols, ms);
      items.push(dto);
    }
    return { items };
  }

  // ------------------------------------------------------------------ start
  /** `notify` (0659): the owner gets a mail (kind export_ready) when this export is done or failed; set only by a scheduled export whose `mail` flag is on. */
  async start(auth: AuthContext, raw: unknown, idemKey: string | undefined, onStarted: (go: () => void) => void, notify?: ExportNotify): Promise<Record<string, unknown>> {
    const body: Body = parse(bodySchema, raw ?? {});
    // EXCEL-07 (decision 335): an xlsx export is an Excel download, so its per-person rate comes
    // from the Excel settings (`download_rate_limit_per_minute`, Settings > Data > Imports >
    // Excel security), not the operational limit. A PDF pack is not Excel and keeps the
    // operational `rate.export_per_minute` (0913). One export, one counter.
    const excelSettings = excelSecuritySettings();
    const isExcelDownload = (body.format ?? 'xlsx') === 'xlsx';
    const perMinute = isExcelDownload
      ? (excelSettings.enabled ? excelSettings.download_rate_limit_per_minute : 0)
      : limit('rate.export_per_minute');
    if (perMinute > 0) {
      const wait = await this.limiter.hit(`${isExcelDownload ? 'excel-download' : 'export'}:${auth.user.id}`, perMinute);
      if (wait > 0) {
        await this.syslog.write('warn', 'export_rate_limited', { limit: perMinute, excel_download: isExcelDownload }, auth.user.id);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many exports were started in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
    if (body.site_pack && (body.parts?.length || body.view || body.regions)) {
      throw problems.validation([{ path: '/site_pack', code: 'site_pack_exclusive', message: 'Send the site pack alone: not with parts, view or regions.' }]);
    }
    if (body.site_pack?.parts && new Set(body.site_pack.parts).size !== body.site_pack.parts.length) throw problems.validation([{ path: '/site_pack/parts', code: 'duplicate', message: 'A part is listed twice.' }]);
    if (body.format && body.site_pack) throw problems.validation([{ path: '/format', code: 'site_pack_format', message: 'A site pack is a zip of workbooks: format does not apply to it.' }]);
    if (body.format === 'pdf' && !body.pack && !this.pdf.available()) throw problems.validation([{ path: '/format', code: 'pdf_unavailable', message: 'The PDF engine is not installed on the server. Use xlsx or csv.' }]);
    if (body.pack && (body.parts?.length || body.view || body.regions)) {
      throw problems.validation([{ path: '/pack', code: 'pack_exclusive', message: 'The weekly pack is sent alone: no parts, view or regions.' }]);
    }
    if (body.parts?.length && body.view) {
      throw problems.validation([{ path: '/view', code: 'parts_and_view_exclusive', message: 'Send parts or view, not both.' }]);
    }
    if (body.parts && new Set(body.parts).size !== body.parts.length) throw problems.validation([{ path: '/parts', code: 'duplicate', message: 'A part is listed twice.' }]);
    if (body.regions && new Set(body.regions).size !== body.regions.length) throw problems.validation([{ path: '/regions', code: 'duplicate', message: 'A region is listed twice.' }]);
    const today = await this.today();
    if (body.as_of && body.as_of > today) throw problems.validation([{ path: '/as_of', code: 'future_date', message: 'The date is in the future.' }]);
    if (body.as_of && body.as_of < today) {
      // the Master values are the live read model (site_master_values); there is no history to rebuild an earlier day from (contract 0.15.34)
      throw problems.validation([{ path: '/as_of', code: 'as_of_unsupported', message: 'Only today can be exported: past values are not kept.' }]);
    }

    if (body.pack) {
      const format: PackFormat = body.format ?? 'xlsx';
      await this.pack.precheck(auth, format);
      const packScope: Scope = { kind: 'master_export', export_kind: 'pack', parts: [], view: null, regions: null, as_of: today, pack_format: format };
      return this.idem.run(auth.user.id, 'startMasterExport', idemKey, body, async () => {
        const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_job_create(${JSON.stringify(packScope)}::jsonb)::text AS id`);
        const id = (r[0] as { id: string }).id;
        await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_export.start', 'master_export', ${id}::text, NULL, ${JSON.stringify({ kind: 'pack', pack: 'weekly', format, as_of: today })}::jsonb, NULL)`);
        onStarted(() => this.schedule(id, auth, packScope, notify));
        return { id, kind: 'master_export', status: 'queued', progress: 0, result_file_id: null, created_at: new Date(), finished_at: null };
      });
    }
    const cat = await this.catalogue();
    const info = new Map(cat.map((p) => [p.key, p]));
    const regionsOf = new Map<PartKey, number[] | null>();
    for (const p of cat) regionsOf.set(p.key, await this.exportRegions(p));
    const allowed = (k: PartKey) => info.has(k) && !(Array.isArray(regionsOf.get(k)) && (regionsOf.get(k) as number[]).length === 0);

    let exportKind: Scope['export_kind'];
    let parts: PartKey[];
    let pack: { id: string; site_code: string; region_id: number } | null = null;
    if (body.site_pack) {
      const found = await this.db.tx.$queryRaw<{ id: string; site_code: string; region_id: number }[]>(Prisma.sql`SELECT id::text AS id, site_code, region_id FROM sites WHERE id = ${body.site_pack.site_id}::uuid`);
      if (!found[0]) throw problems.notFound('The site does not exist or is not visible to you.');
      pack = found[0];
      exportKind = 'site_pack';
      parts = body.site_pack.parts ?? cat.filter((p) => allowed(p.key) && p.site_scoped && !SITE_PACK_SKIP.includes(p.key)).map((p) => p.key);
      if (parts.length === 0) throw problems.forbidden('action_forbidden', 'You hold the export grant on no part of this site.');
      const outside = parts.filter((k) => { const r = regionsOf.get(k) ?? null; return r !== null && !r.includes((pack as { region_id: number }).region_id); });
      if (outside.length) {
        throw new ProblemException(403, 'action_forbidden', { detail: 'You may not export these parts for this site.', errors: outside.map((k) => ({ path: `/site_pack/parts/${k}`, code: 'export_denied', message: 'You need the export grant on this part in the region of the site.' })) });
      }
    } else if (body.view) {
      exportKind = 'view';
      parts = [body.view.source];
    } else if (body.parts?.length) {
      exportKind = 'partial';
      parts = body.parts;
    } else {
      exportKind = 'full';
      parts = cat.filter((p) => allowed(p.key)).map((p) => p.key);
      if (parts.length === 0) throw problems.forbidden('action_forbidden', 'You hold the export grant on no part of the project.');
    }
    const denied = parts.filter((k) => !allowed(k));
    if (denied.length) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'You may not export these parts.',
        errors: denied.map((k) => ({ path: `/parts/${k}`, code: 'export_denied', message: 'You need the export grant on this part.' })),
      });
    }
    if (body.regions) {
      const scopes = parts.map((k) => regionsOf.get(k) ?? null);
      const bad = body.regions.filter((r) => !scopes.some((s) => s === null || s.includes(r)));
      if (bad.length) throw problems.validation(bad.map((r) => ({ path: '/regions', code: 'out_of_scope', message: `Region ${r} is outside your export regions.` })));
    }
    let view: View | null = null;
    if (body.view) {
      const offered = await this.columnsOf(auth, info.get(body.view.source) as PartInfo);
      const codes = new Set(offered.map((c) => c.code));
      const wrong = body.view.columns.map((c, i) => [c, i] as const).filter(([c]) => !codes.has(c));
      if (wrong.length) throw problems.validation(wrong.map(([c, i]) => ({ path: `/view/columns/${i}`, code: 'unknown_column', message: `${c} is not a column of ${body.view?.source}.` })));
      if (new Set(body.view.columns).size !== body.view.columns.length) throw problems.validation([{ path: '/view/columns', code: 'duplicate', message: 'A column is listed twice.' }]);
      if (body.view.source === 'tasks' && typeof body.view.filters.site_id !== 'string') {
        throw problems.validation([{ path: '/view/filters/site_id', code: 'required', message: 'The task list of a site is exported with its site_id.' }]);
      }
      view = body.view;
    }
    const scope: Scope = { kind: 'master_export', export_kind: exportKind, parts: exportKind === 'view' ? [] : parts, view, regions: body.regions ?? null, as_of: body.as_of ?? today, ...(body.format ? { format: body.format } : {}), ...(pack ? { site_id: pack.id, site_code: pack.site_code } : {}) };
    return this.idem.run(auth.user.id, 'startMasterExport', idemKey, body, async () => {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_job_create(${JSON.stringify(scope)}::jsonb)::text AS id`);
      const id = (r[0] as { id: string }).id;
      await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_export.start', 'master_export', ${id}::text, NULL,
        ${JSON.stringify({ kind: exportKind, parts, view, regions: scope.regions, as_of: scope.as_of, format: scope.format ?? 'xlsx', site_id: scope.site_id ?? null })}::jsonb, NULL)`);
      onStarted(() => this.schedule(id, auth, scope, notify));
      return { id, kind: 'master_export', status: 'queued', progress: 0, result_file_id: null, created_at: new Date(), finished_at: null };
    });
  }

  // ------------------------------------------------------------------ list and download
  protected jobDto(j: JobRow): Record<string, unknown> {
    const expired = j.status === 'done' && j.expires_at !== null && j.expires_at.getTime() < Date.now();
    return {
      id: j.id,
      kind: j.scope.export_kind,
      parts: j.scope.parts ?? [],
      ...(j.scope.view ? { view: j.scope.view } : {}),
      job_id: j.id,
      created_at: j.created_at,
      status: expired ? 'expired' : j.status,
      regions: j.scope.regions ?? [],
      as_of: j.scope.as_of,
      format: j.scope.pack_format ?? j.scope.format ?? 'xlsx',
      ...(j.scope.site_id ? { site_id: j.scope.site_id } : {}),
      ...this.jobDtoTail(j),
    };
  }

  /** The file name: the full Master, one part, or several parts. */
  private fileName(s: Scope, at: Date): string {
    if (s.export_kind === 'site_pack') return `PMIS_SitePack_${(s.site_code ?? 'site').replace(/[^A-Za-z0-9_-]/g, '_')}_${ymd(at)}.zip`;
    const ext = s.pack_format ?? s.format ?? 'xlsx';
    if (s.export_kind === 'pack') return `PMIS_Weekly_Pack_${ymd(at)}.${ext}`;
    if (s.export_kind === 'full') return `PMIS_Site_Master_${ymd(at)}.${ext}`;
    const parts = s.export_kind === 'view' && s.view ? [s.view.source] : s.parts;
    const tag = parts.length === 1 ? (parts[0] as string).split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') : 'Parts';
    return `PMIS_${tag}_${ymd(at)}.${ext}`;
  }

  /** GET /exports/master/{id}/download: the requester's own finished file only (anyone else: 404), audited before the first byte. */
  async download(auth: AuthContext, rawId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const j = await this.ownedJob<JobRow>(auth, rawId);
    const name = this.fileName(j.scope, j.created_at);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_export.download', 'master_export', ${j.id}::text, NULL,
      ${JSON.stringify({ export_id: j.id, download_name: name, site_id: j.scope.site_id ?? null, kind: j.scope.export_kind, parts: j.scope.parts, view: j.scope.view, regions: j.scope.regions,
        row_count: j.file_count, size_bytes: j.size_bytes === null ? null : Number(j.size_bytes) })}::jsonb, NULL)`);
    const format = j.scope.pack_format ?? j.scope.format ?? 'xlsx';
    return this.downloadFile(j, name,
      j.scope.export_kind === 'site_pack' ? 'application/zip' : format === 'pdf' ? 'application/pdf' : format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  // ------------------------------------------------------------------ the worker
  private schedule(id: string, auth: AuthContext, scope: Scope, notify?: ExportNotify): void {
    this.scheduleWork(id, 'master export', () => this.work(id, auth, scope, notify));
  }

  private async work(id: string, auth: AuthContext, scope: Scope, notify?: ExportNotify): Promise<void> {
    await new Promise((r) => setTimeout(r, 25)); // the request transaction that created the job commits first
    const pack = scope.export_kind === 'site_pack';
    const tmp = join(tmpdir(), `workspace-master-${id}.${pack ? 'zip' : 'xlsx'}`);
    const fmt = scope.pack_format ?? scope.format;
    const ext = pack ? 'zip' : fmt === 'pdf' ? 'pdf' : fmt === 'csv' ? 'csv' : 'xlsx';
    const tmpDir = await fs.mkdtemp(join(tmpdir(), 'sham-master-'));
    const tmp = join(tmpDir, `export.${ext}`);
    let key: string | null = null;
    try {
      await this.inContext(auth, () => this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'running', 0, NULL, NULL, NULL, NULL)`));
      await this.inContext(auth, async () => {
        let counts: SheetCount[];
        if (scope.export_kind === 'pack') {
          // dashboard item 7: the weekly pack is built in memory by WeeklyPackService (the dashboard figures with the caller's own rights) and stored like any export
          const pk = await this.pack.build(auth, scope.pack_format ?? 'xlsx');
          await fs.writeFile(tmp, pk.buffer, { mode: 0o600, flag: 'wx' });
          counts = [{ sheet: pk.sheets.join(', '), part: 'weekly_pack', rows: pk.rows }];
        } else if (pack) {
          counts = await this.writePack(tmp, id, auth, scope);
        } else if (scope.format === 'csv' || scope.format === 'pdf') {
          // DIRECT-ACT-46: the same sheets writeBook builds, captured row by row and rendered as one CSV or PDF file.
          const capture = captureWorkbook();
          counts = await this.writeBook(capture.wb, id, auth, scope);
          const buffer = scope.format === 'csv'
            ? Buffer.from(sheetsToCsv(capture.sheets), 'utf8')
            : await this.pdf.renderHtml(sheetsToHtml(capture.sheets), { orientation: 'landscape', title: `PMIS export ${scope.as_of}` });
          await fs.writeFile(tmp, buffer, { mode: 0o600, flag: 'wx' });
        } else {
          const wb = workbookWriter(tmp);
          counts = await this.writeBook(wb, id, auth, scope);
          await wb.commit();
        }
        const size = (await fs.stat(tmp)).size;
        // generated by Workspace from database values only: stored encrypted, not sent to the virus scanner (Q195, as the log exports);
        // the key comes from the Excel surface registry prefix (weekly pack and Master export are distinct surfaces)
        key = await storeExcelSurfaceWorkbookStream(
          this.storage.store, scope.export_kind === 'pack' ? 'weekly-pack' : 'master-export', createReadStream(tmp), size,
        );
        const master = pack ? undefined : counts.find((c) => c.sheet === MASTER_SHEET);
        const rowCount = master ? master.rows : counts.reduce((n, c) => n + c.rows, 0);
        await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'done', 1, ${rowCount}::int, ${size}::bigint, ${key}::text, NULL)`);
        await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('master_export.done', 'master_export', ${id}::text, NULL,
          ${JSON.stringify({ kind: scope.export_kind, parts: scope.parts, view: scope.view, regions: scope.regions, site_id: scope.site_id ?? null, row_count: rowCount, sheets: counts, size_bytes: size })}::jsonb, NULL)`);
        if (notify) await this.notifyOwner(auth, id, notify, true, rowCount, null);
        // R1-3 (0900): the schedule alert slot is evaluated with the row count this run produced; a failing
        // evaluation never fails the export that already finished.
        if (notify?.scheduleId) {
          await this.db.tx.$executeRaw`SAVEPOINT sham_schedule_alert`;
          try {
            await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_alert_evaluate(${notify.scheduleId}::uuid, ${rowCount}::bigint)`);
            await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_schedule_alert`;
          } catch { await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_schedule_alert`; }
        }
      }, 600_000);
    } catch (e) {
      const msg = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      if (key) await this.storage.store.remove(key).catch(() => undefined);
      await this.inContext(auth, () => this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'failed', NULL, NULL, NULL, NULL, ${msg.slice(0, 300)}::text)`)).catch(() => undefined);
      if (notify) await this.inContext(auth, () => this.notifyOwner(auth, id, notify, false, 0, msg)).catch((err: unknown) => { console.warn('[p1] swallowed error in master-export.service.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      await this.syslog.write('error', 'master export failed', { job_id: id, error: msg });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch((err: unknown) => { console.warn('[p1] swallowed error in master-export.service.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  }

  /**
   * The mail of a scheduled export (0659): plain text, English and Arabic, no file attached and no data in it, only the schedule name, the outcome and the link to
   * Exports (the file stays behind the owner's sign-in). Queued in the worker transaction, so a failed export does not claim success. Never throws.
   */
  private async notifyOwner(auth: AuthContext, id: string, notify: ExportNotify, ok: boolean, rows: number, error: string | null): Promise<void> {
    type Outcome = { channel: 'email' | 'push'; kind: 'email' | 'push'; value: string; status: 'sent' | 'failed' | 'skipped'; reason: string | null };
    const outcomes: Outcome[] = [];
    await this.db.tx.$executeRaw`SAVEPOINT sham_export_mail`;
    try {
      const nm = notify.name.replace(/[\r\n]+/g, ' ').slice(0, 80);
      const en = ok ? `Your scheduled export "${nm}" is ready (${rows} rows). Open Exports to download it: {{app_url}}/templates?tab=exports` : `Your scheduled export "${nm}" failed: ${error ?? 'unknown error'}. Open Exports to see it: {{app_url}}/templates?tab=exports`;
      const ar = ok ? `التصدير المجدول "${nm}" جاهز (${rows} صفًا). افتح التصدير لتنزيله: {{app_url}}/templates?tab=exports` : `فشل التصدير المجدول "${nm}": ${error ?? 'خطأ غير معروف'}. افتح التصدير للاطلاع عليه: {{app_url}}/templates?tab=exports`;
      await this.mail.sendToUser(auth.user.id, { kind: 'export_ready', subject: ok ? `Workspace: export ready, ${nm}` : `Workspace: export failed, ${nm}`, text: `${en}\n\n${ar}`, dedupKey: `export_ready:${id}` });
      const subject = ok ? `Sham EPM: export ready, ${nm}` : `Sham EPM: export failed, ${nm}`;
      const text = `${en}\n\n${ar}`;
      // Sealed transport only (12225 store, central runtime activation): a delivery-list
      // recipient is sent to only when the channel is switched on and complete in the
      // sealed Settings AND the central runtime itself is effective (an unseal failure
      // or a cleared secret makes it disabled). Server-environment values alone never
      // suffice: with the sealed row off or incomplete the sealed check is false, and
      // queue acceptance or a push subscription alone is never reported as sent.
      const sealedReady = async (channel: 'smtp' | 'vapid'): Promise<boolean> => {
        try {
          const r = await this.db.tx.$queryRaw<{ ready: boolean }[]>(
            Prisma.sql`SELECT export_delivery_transport_ready(${channel}::text) AS ready`);
          return r[0]?.ready === true;
        } catch { return false; }
      };
      const mailReady = ((notify.emails?.length ?? 0) + (notify.user_ids?.length ?? 0)) === 0
        || (await sealedReady('smtp') && (await this.mail.healthWord().catch(() => 'disabled' as const)) !== 'disabled');
      const pushReady = notify.push !== true
        || (await sealedReady('vapid')
          && (await Promise.resolve().then(() => this.push.config_()).catch(() => ({ enabled: false }))).enabled === true);
      if (notify.mail !== false) await this.mail.sendToUser(auth.user.id, { kind: 'export_ready', subject, text, dedupKey: `export_ready:${id}` });
      for (const email of notify.emails ?? []) {
        const tag = createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 12);
        if (!mailReady) {
          outcomes.push({ channel: 'email', kind: 'email', value: email, status: 'failed', reason: 'mail_not_activated' });
          continue;
        }
        try {
          const queued = await this.mail.sendToAddress(email, { kind: 'export_ready', subject, text, dedupKey: `export_ready:${id}:${tag}` });
          outcomes.push({ channel: 'email', kind: 'email', value: email, status: queued ? 'sent' : 'skipped', reason: queued ? null : 'mail_not_queued' });
        } catch {
          outcomes.push({ channel: 'email', kind: 'email', value: email, status: 'failed', reason: 'mail_failed' });
        }
      }
      for (const userId of notify.user_ids ?? []) {
        const tag = createHash('sha256').update(userId).digest('hex').slice(0, 12);
        if (!mailReady) {
          outcomes.push({ channel: 'email', kind: 'push', value: userId, status: 'failed', reason: 'mail_not_activated' });
        } else try {
          const queued = await this.mail.sendToUser(userId, { kind: 'export_ready', subject, text, dedupKey: `export_ready:${id}:${tag}` });
          outcomes.push({ channel: 'email', kind: 'push', value: userId, status: queued ? 'sent' : 'skipped', reason: queued ? null : 'mail_not_queued' });
        } catch {
          outcomes.push({ channel: 'email', kind: 'push', value: userId, status: 'failed', reason: 'mail_failed' });
        }
        if (notify.push) {
          try {
            const r = await this.db.tx.$queryRaw<{ s: string }[]>(Prisma.sql`SELECT export_delivery_notify(${userId}::uuid,
              ${ok ? `Scheduled export ready: ${nm}` : `Scheduled export failed: ${nm}`}::text,
              ${ok ? `The scheduled export "${nm}" is ready (${rows} rows). Open Exports to download it.` : `The scheduled export "${nm}" failed.`}::text,
              '/templates?tab=exports'::text) AS s`);
            const state = r[0]?.s;
            // The in-app notice stands either way; the push outcome is sent only when the
            // sealed VAPID channel is effective and the recipient holds a subscription.
            outcomes.push(!pushReady
              ? { channel: 'push', kind: 'push', value: userId, status: 'failed', reason: 'push_not_activated' }
              : state === 'sent'
                ? { channel: 'push', kind: 'push', value: userId, status: 'sent', reason: null }
                : { channel: 'push', kind: 'push', value: userId, status: 'failed', reason: state === 'no_subscription' ? 'no_subscription' : 'push_not_activated' });
          } catch {
            outcomes.push({ channel: 'push', kind: 'push', value: userId, status: 'failed', reason: 'push_failed' });
          }
        }
      }
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_export_mail`;
    } catch {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_export_mail`;
      return;
    }
    // DIRECT-ACT-46 (9994): one results-log row per recipient and channel, for the
    // scheduled run and the test alike. A test row recorded as queued at start is
    // finished in place; a scheduled row is inserted with its final state. The
    // recipient is masked in the database and a log failure never fails delivery.
    if (!notify.scheduleId || outcomes.length === 0) return;
    for (const o of outcomes) {
      await this.db.tx.$executeRaw`SAVEPOINT sham_delivery_log`;
      try {
        await this.db.tx.$queryRaw(Prisma.sql`SELECT export_schedule_delivery_log_finish(${notify.scheduleId}::uuid, ${id}::uuid,
          ${notify.trigger ?? 'scheduled'}::text, ${o.channel}::text, ${o.kind}::text, ${o.value}::text,
          ${o.status}::text, ${o.reason}::text, ${ok ? null : (error ?? 'export_failed').slice(0, 300)}::text) AS j`);
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_delivery_log`;
      } catch {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_delivery_log`;
      }
    }
  }

  /**
   * D5 (0.15.461): the site pack of one site, a zip with one workbook per part and a README. It runs as the requester (row-level security, the export
   * grant per part and region), offers only the columns the caller may export (a Master column of another part needs that part's grant; a hidden site
   * custom field is left out), and skips voided records. Project-wide figures and the dismantle part are not in a site pack.
   */
  private async writePack(file: string, id: string, auth: AuthContext, scope: Scope): Promise<SheetCount[]> {
    const siteId = scope.site_id as string;
    const cat = await this.catalogue();
    const info = new Map(cat.map((p) => [p.key, p]));
    const regionsOf = new Map<PartKey, number[] | null>();
    for (const p of cat) regionsOf.set(p.key, await this.exportRegions(p));
    const regionNames = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));
    const parts = scope.parts.filter((k) => info.has(k) && !SITE_PACK_SKIP.includes(k));
    const files: Record<string, Uint8Array> = {};
    const counts: SheetCount[] = [];
    let done = 0;
    for (const k of parts) {
      const p = info.get(k) as PartInfo;
      const regs = regionsOf.get(k) ?? null;
      const columns = (await this.columnsOf(auth, p)).map((c) => c.code);
      const tmp = join(tmpdir(), `workspace-pack-${id}-${k}.xlsx`);
      const tmpDir = await fs.mkdtemp(join(tmpdir(), 'sham-pack-'));
      const tmp = join(tmpDir, 'part.xlsx');
      try {
        const wb = workbookWriter(tmp);
        const view: View = { source: k, filters: { site_id: siteId }, columns };
        let c: SheetCount;
        if (k === 'sites' || k === 'milestones') c = await this.masterViewSheet(wb, auth, view, regs, regionsOf, siteId);
        else if (k === 'tasks') c = await this.tasksViewSheet(wb, auth, view, regs);
        else c = await this.registerSheet(wb, auth, p, regs, regionNames, { filters: { site_id: siteId }, columns, skipVoided: true });
        await wb.commit();
        files[`${k}.xlsx`] = new Uint8Array(await fs.readFile(tmp));
        counts.push(c);
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch((err: unknown) => { console.warn('[p1] swallowed error in master-export.service.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      }
      done++;
      await this.progress(id, auth, done / Math.max(1, parts.length));
    }
    const me = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
    const readme = [
      `Site pack: ${scope.site_code ?? siteId}`,
      `Generated at: ${new Date().toISOString()}`,
      `Generated by: ${`${me[0]?.display_name ?? ''} ${me[0]?.employee_id?.trim() ?? ''}`.trim()}`,
      'Content: only the parts you may export for this site, and only the columns you may read. Voided records are left out.',
      'Not included: project-wide figures and the dismantle part.',
      'Personal columns: Landlord and contact columns are left empty (decision Q469).',
      ...counts.map((c) => `Rows in ${c.part}.xlsx (${c.sheet}): ${c.rows}`),
    ].join('\r\n') + '\r\n';
    files['README.txt'] = new TextEncoder().encode(readme);
    await fs.writeFile(file, zipSync(files, { level: 6 }), { mode: 0o600, flag: 'wx' });
    return counts;
  }

  /** Writes every sheet of the export; returns the data rows per sheet. */
  private async writeBook(wb: ReturnType<typeof workbookWriter>, id: string, auth: AuthContext, scope: Scope): Promise<SheetCount[]> {
    const cat = await this.catalogue();
    const info = new Map(cat.map((p) => [p.key, p]));
    const regionsOf = new Map<PartKey, number[] | null>();
    for (const p of cat) regionsOf.set(p.key, intersect(await this.exportRegions(p), scope.regions));
    const counts: SheetCount[] = [];
    const regionNames = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));

    if (scope.export_kind === 'view' && scope.view) {
      const v = scope.view;
      const p = info.get(v.source) as PartInfo;
      const regs = regionsOf.get(v.source) ?? null;
      if (v.source === 'sites' || v.source === 'milestones') counts.push(await this.masterViewSheet(wb, auth, v, regs, regionsOf));
      else if (v.source === 'tasks') counts.push(await this.tasksViewSheet(wb, auth, v, regs));
      else if (v.source === 'project_status') counts.push(await this.projectStatusSheet(wb, auth, regs, v.columns));
      else counts.push(await this.registerSheet(wb, auth, p, regs, regionNames, { filters: v.filters, columns: v.columns, includeTotals: v.include_totals === true }));
    } else {
      const parts = scope.parts.filter((k) => info.has(k));
      const masterParts = parts.filter((k) => MASTER_SHEET_PARTS.includes(k));
      const steps = (masterParts.length ? 1 : 0) + parts.filter((k) => !NON_REGISTER.includes(k) || k === 'project_status').length;
      let done = 0;
      const tick = async () => { done++; await this.progress(id, auth, done / Math.max(1, steps)); };
      if (masterParts.length) {
        counts.push(await this.masterSheet(wb, auth, masterParts, regionsOf));
        await tick();
      }
      if (parts.includes('project_status')) {
        counts.push(await this.projectStatusSheet(wb, auth, regionsOf.get('project_status') ?? null, null));
        await tick();
      }
      for (const k of parts) {
        if (NON_REGISTER.includes(k)) continue;
        counts.push(await this.registerSheet(wb, auth, info.get(k) as PartInfo, regionsOf.get(k) ?? null, regionNames, null));
        await tick();
      }
    }
    // the last sheet says what the file holds (it is not a Master sheet: the comparison reads the sheets above)
    const about = new SheetWriter(wb.addWorksheet('Export Info'));
    const me = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${auth.user.id}::uuid`);
    const lines: [string, unknown][] = [
      ['Export', scope.export_kind], ['Parts', scope.export_kind === 'view' ? scope.view?.source : scope.parts.join(', ')],
      ['Filters', scope.view ? JSON.stringify(scope.view.filters) : ''], ['Columns', scope.view ? scope.view.columns.join(', ') : 'Master layout'],
      ['Regions', scope.regions ? scope.regions.map((r) => regionNames.get(r) ?? r).join(', ') : 'All of your export regions'], ['As of', scope.as_of],
      ['Generated at', new Date().toISOString()], ['Generated by', `${me[0]?.display_name ?? ''} ${me[0]?.employee_id?.trim() ?? ''}`.trim()],
      ['Personal columns', 'Landlord and contact columns are left empty (decision Q469).'],
      ...counts.map((c): [string, unknown] => [`Rows: ${c.sheet}`, c.rows]),
    ];
    let n = 1;
    for (const l of lines) about.write(n++, l, false);
    await about.commit();
    return counts;
  }

  // ------------------------------------------------------------------ the Master sheet
  /** The values of the Master columns of some sites, from the read model of Site Master (site_master_values); register-owned values need the register's view grant in the site's region. */
  private async masterValues(auth: AuthContext, ids: string[], ords: number[], siteRegion: Map<string, number>): Promise<Map<string, Map<number, string | null>>> {
    const vals = await this.db.tx.$queryRaw<{ site_id: string; ord: number; value: string | null; register_key: string | null; kind: string | null }[]>(Prisma.sql`
      SELECT v.site_id::text AS site_id, v.ord, v.value, v.register_key, v.src_kind AS kind FROM site_master_values v
      WHERE v.site_id = ANY(${ids}::uuid[]) AND v.ord = ANY(${ords}::int[])`);
    // a not-tracked column filled by a site custom field follows that field's rule for the caller (hidden = left empty)
    const hiddenOrds = vals.some((v) => v.kind === 'custom_field')
      ? new Set((await this.db.tx.$queryRaw<{ ord: number }[]>(Prisma.sql`
          SELECT mc.ord FROM field_definitions fd JOIN master_columns mc ON mc.letter = fd.master_export_column OR mc.source_field_id = fd.id
          WHERE fd.entity_type::text = 'site' AND fd.is_active
            AND coalesce(app_resolve_field_access(${auth.user.id}::uuid, fd.id)::text, 'edit') = 'hidden'`)).map((r) => r.ord))
      : new Set<number>();
    const keys = [...new Set(vals.map((v) => v.register_key).filter((k): k is string => k !== null))];
    const regs = new Map<string, number[] | null | false>();
    const projsOf = new Map<string, string[] | null>();
    const siteProject = new Map<string, string | null>();
    if (keys.length) {
      const modules = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(Prisma.sql`SELECT register_key, module_key FROM register_definitions WHERE register_key = ANY(${keys}::text[])`);
      for (const m of modules) {
        regs.set(m.register_key, await this.access.regions(m.module_key, 'view'));
        // Register-owned values also pass the register's project door (12312): a value
        // from an excluded project's record stays empty in the export, region or not.
        projsOf.set(m.register_key, await this.access.projects(m.module_key, 'view'));
      }
      for (const s of await this.db.tx.$queryRaw<{ id: string; project_id: string | null }[]>(Prisma.sql`SELECT id::text AS id, project_id::text AS project_id FROM sites WHERE id = ANY(${ids}::uuid[])`)) {
        siteProject.set(s.id, s.project_id);
      }
    }
    const out = new Map<string, Map<number, string | null>>();
    for (const v of vals) {
      if (v.kind === 'custom_field' && hiddenOrds.has(v.ord)) continue;
      if (v.register_key !== null) {
        const r = regs.get(v.register_key);
        if (r === undefined || r === false || (r !== null && !r.includes(siteRegion.get(v.site_id) ?? -1))) continue;
        const projs = projsOf.get(v.register_key);
        const projectId = siteProject.get(v.site_id) ?? null;
        if (projs === undefined || (projs !== null && projectId !== null && !projs.includes(projectId))) continue;
      }
      const m = out.get(v.site_id) ?? new Map<number, string | null>();
      if (m.get(v.ord) == null) m.set(v.ord, v.value);
      out.set(v.site_id, m);
    }
    return out;
  }

  /**
   * The Master sheet of a full or partial export: the 187 columns in the Master's order and header rows, plus the site custom fields with a Master export
   * column. Every column is kept (the layout can be pasted into the Master); a part not chosen, or not exportable in the site's region, stays empty.
   */
  private async masterSheet(wb: ReturnType<typeof workbookWriter>, auth: AuthContext, parts: PartKey[], regionsOf: Map<PartKey, number[] | null>): Promise<SheetCount> {
    const cols = padMasterColumns(await this.masterColumns());
    const ms = await this.milestoneLetters();
    const custom = parts.includes('sites') ? await this.siteCustomFields(auth) : [];
    const owner = cols.map((c) => columnPart(c, ms));
    const sheet = new SheetWriter(wb.addWorksheet(MASTER_SHEET, { views: [{ state: 'frozen', xSplit: 2, ySplit: MASTER_FIRST_DATA_ROW - 1 }] }));
    const head = masterHeaderRows([...cols, ...custom.map((f, i) => ({ group_top: i === 0 ? 'CUSTOM FIELDS' : null, group_mid: null, name: `${f.label_en} (${f.letter})` }))]);
    head.forEach((r, i) => sheet.write(i + 1, r, false));
    const union = unionRegions(parts.map((k) => regionsOf.get(k) ?? null));
    const sites = await this.db.tx.$queryRaw<{ id: string; site_code: string; region_id: number; custom: Record<string, unknown> | null }[]>(Prisma.sql`
      SELECT s.id::text AS id, s.site_code, s.region_id, s.custom FROM sites s
      WHERE s.is_active ${union === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${union}::int[])`}
      ORDER BY s.site_code COLLATE "C"`);
    const ords = cols.filter((c) => c.owner !== BLANK_MASTER_OWNER).map((c) => c.ord);
    let rowNo = MASTER_FIRST_DATA_ROW;
    for (let i = 0; i < sites.length; i += MASTER_ROW_BATCH) {
      const batch = sites.slice(i, i + MASTER_ROW_BATCH);
      const region = new Map(batch.map((s) => [s.id, s.region_id]));
      const values = await this.masterValues(auth, batch.map((s) => s.id), ords, region);
      for (const [j, s] of batch.entries()) {
        const v = values.get(s.id) ?? new Map<number, string | null>();
        const inPart = (k: PartKey | 'all') => {
          if (k === 'all') return true;
          if (!parts.includes(k)) return false;
          const r = regionsOf.get(k) ?? null;
          return r === null || r.includes(s.region_id);
        };
        const row: unknown[] = cols.map((c, ci) => (c.owner === BLANK_MASTER_OWNER ? null : c.ord === 1 ? i + j + 1 : inPart(owner[ci] as PartKey | 'all') ? (v.get(c.ord) ?? null) : null));
        for (const f of custom) row.push(inPart('sites') ? (s.custom ?? {})[f.code] : null);
        sheet.write(rowNo++, row);
      }
    }
    await sheet.commit();
    return { sheet: MASTER_SHEET, part: parts.join(','), rows: sheet.rows };
  }

  /** Paged read of a list endpoint through its own service (its filters, its F3 filter tree, its visibility and field rules). */
  private async *pages(fetch: (q: Record<string, unknown>) => Promise<{ items: unknown[]; page: { next_cursor: string | null } }>, filters: Record<string, unknown>) {
    const q: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(filters)) {
      if (NOT_A_FILTER.has(k) || v === null || v === undefined || v === '') continue;
      q[k] = Array.isArray(v) ? v.map(String).join(',') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
    let cursor: string | null = null;
    for (;;) {
      const r = await fetch({ ...q, limit: LIST_PAGE, ...(cursor ? { cursor } : {}) });
      yield r.items as Record<string, unknown>[];
      cursor = r.page.next_cursor;
      if (!cursor) return;
    }
  }

  /** "Export current view" of the Sites list or Site Master: the rows of GET /sites with the same query, the chosen columns in screen order, Master header rows. */
  private async masterViewSheet(
    wb: ReturnType<typeof workbookWriter>, auth: AuthContext, v: View, regs: number[] | null, regionsOf: Map<PartKey, number[] | null>, onlySite?: string,
  ): Promise<SheetCount> {
    const cols = await this.masterColumns();
    const ms = await this.milestoneLetters();
    // a Master column owned by another part (milestones, tasks, dismantle) is written only where the caller may export that part
    const canPart = (own: PartKey | 'all', region: number): boolean => {
      if (own === 'all') return true;
      if (!regionsOf.has(own)) return false;
      const r = regionsOf.get(own) ?? null;
      return r === null || r.includes(region);
    };
    const byOrd = new Map(cols.map((c) => [c.ord, c]));
    const byLetter = new Map(cols.map((c) => [letterCode(c.letter), c]));
    const custom = new Map((await this.siteCustomFields(auth)).map((f) => [`cf:${f.code}`, f]));
    const spec = v.columns.map((code): { code: string; ord: number | null; own: PartKey | 'all'; head: { group_top: string | null; group_mid: string | null; name: string | null } } => {
      const fixed = SITE_FIXED[code];
      const mc = fixed ? (fixed.ord ? byOrd.get(fixed.ord) : undefined) : byLetter.get(code);
      if (mc) return { code, ord: mc.ord, own: fixed ? 'all' : columnPart(mc, ms), head: { group_top: mc.group_top, group_mid: mc.group_mid, name: mc.name ?? mc.header } };
      const cf = custom.get(code);
      return { code, ord: null, own: 'all', head: { group_top: null, group_mid: null, name: cf ? cf.label_en : (fixed?.en ?? code) } };
    });
    const sheet = new SheetWriter(wb.addWorksheet(MASTER_SHEET, { views: [{ state: 'frozen', ySplit: MASTER_FIRST_DATA_ROW - 1 }] }));
    masterHeaderRows(spec.map((s) => s.head)).forEach((r, i) => sheet.write(i + 1, r, false));
    const ords = spec.map((s) => s.ord).filter((o): o is number => o !== null);
    let rowNo = MASTER_FIRST_DATA_ROW;
    for await (const items of this.pages((q) => this.sites.list(auth, q) as Promise<{ items: unknown[]; page: { next_cursor: string | null } }>, { ...v.filters, ...(v.sort ? { sort: v.sort } : {}) })) {
      const page = items.filter((it) => (regs === null || regs.includes(Number(it.region_id))) && (!onlySite || String(it.id) === onlySite));
      if (!page.length) continue;
      const ids = page.map((it) => String(it.id));
      const region = new Map(page.map((it) => [String(it.id), Number(it.region_id)]));
      const values = await this.masterValues(auth, ids, ords, region);
      const customs = custom.size
        ? new Map((await this.db.tx.$queryRaw<{ id: string; custom: Record<string, unknown> | null }[]>(Prisma.sql`SELECT id::text AS id, custom FROM sites WHERE id = ANY(${ids}::uuid[])`)).map((r) => [r.id, r.custom ?? {}]))
        : new Map<string, Record<string, unknown>>();
      for (const it of page) {
        const vals = values.get(String(it.id)) ?? new Map<number, string | null>();
        sheet.write(rowNo++, spec.map((s) => {
          if (s.code === 'current_stage') return it.next_milestone ?? null;
          if (s.code.startsWith('cf:')) return customs.get(String(it.id))?.[s.code.slice(3)] ?? null;
          if (s.ord === null || !canPart(s.own, Number(it.region_id))) return null;
          return vals.get(s.ord) ?? null;
        }));
      }
    }
    await sheet.commit();
    return { sheet: MASTER_SHEET, part: v.source, rows: sheet.rows };
  }

  /** "Export current view" of the task grid of a site: GET /sites/{id}/tasks with the same query (stage, stream, view, F3 filter), the chosen columns. */
  private async tasksViewSheet(wb: ReturnType<typeof workbookWriter>, auth: AuthContext, v: View, regs: number[] | null): Promise<SheetCount> {
    const sheet = new SheetWriter(wb.addWorksheet('Tasks', { views: [{ state: 'frozen', ySplit: 1 }] }));
    sheet.write(1, v.columns.map((c) => TASK_COLUMNS[c]?.[0] ?? c), false);
    const q: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v.filters)) if (k !== 'site_id' && x !== null && x !== undefined && x !== '') q[k] = typeof x === 'object' ? JSON.stringify(x) : String(x);
    const res = (await this.sites.tasks(auth, String(v.filters.site_id), q)) as { stages: { code: string; tasks: Record<string, unknown>[] }[] };
    const stage = typeof v.filters.stage_code === 'string' && v.filters.stage_code ? v.filters.stage_code : null;
    let n = 2;
    for (const st of res.stages) {
      if (stage && st.code !== stage) continue;
      for (const t of st.tasks) {
        if (regs !== null && !regs.includes(Number(t.region_id))) continue;
        const sla = (t.sla ?? {}) as Record<string, unknown>;
        const bic = (t.ball_in_court ?? null) as { holders?: { label?: string; employee_id?: string | null }[] } | null;
        const value: Record<string, unknown> = {
          site_code: t.site_code, task_code: t.task_code, task_name: t.name_en, stage: t.stage_code, task_state: t.state,
          holder: (bic?.holders ?? []).map((h) => [h.label, h.employee_id].filter(Boolean).join(' ')).join('; '),
          due_date: sla.due_date ?? null, sla_status: sla.colour ?? null, approved_at: t.approved_date ?? t.approved_at ?? null,
        };
        sheet.write(n++, v.columns.map((c) => value[c] ?? null));
      }
    }
    await sheet.commit();
    return { sheet: 'Tasks', part: 'tasks', rows: sheet.rows };
  }

  /** The Project Status sheet: the activities of the weight set in force with their weight, progress and plan (GET /project-status, same rules). */
  private async projectStatusSheet(wb: ReturnType<typeof workbookWriter>, auth: AuthContext, regs: number[] | null, columns: string[] | null): Promise<SheetCount> {
    const cols = columns ?? Object.keys(PS_COLUMNS);
    const sheet = new SheetWriter(wb.addWorksheet('Project Status'));
    sheet.write(1, cols.map((c) => PS_COLUMNS[c]?.[0] ?? c), false);
    // project-wide figures only for an exporter limited to no region; otherwise one block per export region (GET /project-status takes one region)
    const scopes: (number | null)[] = regs === null ? [null] : [...regs].sort((a, b) => a - b);
    let n = 2;
    for (const region of scopes) {
      const ps = (await this.projectStatus.get(auth, region === null ? {} : { region_id: String(region) })) as Record<string, unknown>;
      if (scopes.length > 1) sheet.write(n++, cols.map((_c, i) => (i === 0 ? `Region ${region}` : null)), false);
      for (const a of (Array.isArray(ps.activities) ? ps.activities : []) as Record<string, unknown>[]) {
        const value: Record<string, unknown> = {
          activity_code: a.code ?? a.activity_code ?? null, activity_name: a.name_en ?? a.name ?? null, weight: a.weight ?? null,
          progress_pct: a.progress_pct ?? a.actual_pct ?? null, planned_pct: a.planned_pct ?? null,
        };
        sheet.write(n++, cols.map((c) => value[c] ?? null));
      }
      const label = region === null ? 'Project' : `Region ${region}`;
      sheet.write(n + 1, cols.map((c) => (c === 'activity_code' ? label : c === 'progress_pct' ? ps.progress_pct : c === 'planned_pct' ? ps.planned_pct : null)), false);
      n += 3;
    }
    await sheet.commit();
    return { sheet: 'Project Status', part: 'project_status', rows: sheet.rows };
  }

  /**
   * A register sheet in its Master layout (register maps of the Master import read in reverse, or the template columns). The rows are the current
   * records the register list shows the caller (GET /registers/{key}/records: visibility, field rules, F3 filter), limited to the export regions; a
   * voided record is left out of a full or partial export. A view export keeps the list's own filters and the chosen columns in screen order.
   */
  /**
   * Contract 0.15.266 (migration 0371): the archive of a project data reset. One sheet per register on the CURRENT template (the sheet layout of the
   * Master export, so the file can be uploaded again through the template), holding only the records the reset deletes, in every state. The caller
   * runs it as the System Admin who makes the archive. Returns the rows per register.
   */
  async archiveRegisters(auth: AuthContext, filename: string, byRegister: Map<string, Set<string>>): Promise<SheetCount[]> {
    const cat = await this.catalogue();
    const regionNames = new Map((await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions`)).map((r) => [r.id, r.name_en]));
    const wb = workbookWriter(filename);
    const counts: SheetCount[] = [];
    for (const [register, ids] of [...byRegister].sort((a, b) => a[0].localeCompare(b[0]))) {
      const p = cat.find((c) => c.register === register);
      if (!p) { counts.push({ sheet: register, part: register as PartKey, rows: 0 }); continue; }
      counts.push(await this.registerSheet(wb, auth, p, null, regionNames, null, ids));
    }
    const about = new SheetWriter(wb.addWorksheet('Archive Info'));
    const lines: [string, unknown][] = [['Archive of', 'project data reset'], ['Generated at', new Date().toISOString()],
      ['Restore', 'Upload this file again through the template of each register: the rows enter L1 and then L2 as new data.'],
      ...counts.map((c): [string, unknown] => [`Rows: ${c.sheet}`, c.rows])];
    let n = 1;
    for (const l of lines) about.write(n++, l, false);
    await about.commit();
    await wb.commit();
    return counts;
  }

  private async registerSheet(
    wb: ReturnType<typeof workbookWriter>, auth: AuthContext, p: PartInfo, regs: number[] | null, regionNames: Map<number, string>,
    view: { filters: Record<string, unknown>; columns: string[]; skipVoided?: boolean; includeTotals?: boolean } | null, only?: Set<string>,
  ): Promise<SheetCount> {
    const layout = await this.exportLayout(p);
    let columns: RegisterSheetColumn[] = layout.columns;
    if (view) {
      columns = view.columns.map((code): RegisterSheetColumn => {
        if (code === 'site_code') return { header: 'Site ID', source: 'site', code, personal: false };
        if (code === 'region') return { header: 'Region', source: 'region', code, personal: false };
        if (code === 'record_type') return { header: 'Record Type', source: 'record_type', code, personal: false };
        if (code === 'state') return { header: 'State', source: 'state', code, personal: false };
        return layout.columns.find((c) => c.code === code) ?? { header: code, source: 'none', code, personal: false };
      });
    }
    const sheet = new SheetWriter(wb.addWorksheet(layout.sheet, { views: [{ state: 'frozen', ySplit: layout.header_row }] }));
    for (let r = 1; r < layout.header_row; r++) sheet.write(r, [], false);
    sheet.write(layout.header_row, columns.map((c) => c.header), false);
    let n = layout.first_data_row;
    let no = 1;
    const filters = view ? view.filters : {};
    // C3-4: totals of exactly the rows and permitted columns this sheet writes, labelled with their scope
    const totals = view?.includeTotals ? new ExportTotals(columns.length) : null;
    for await (const items of this.pages((q) => this.registers.listRecords(auth, p.register as string, q), filters)) {
      for (const it of items) {
        if (only && !only.has(String(it.entity_id))) continue;   // the archive of a reset: only the records it deletes, every state
        if ((!view || view.skipVoided) && !only && it.state === 'voided') continue;
        const region = it.region_id === null || it.region_id === undefined ? null : Number(it.region_id);
        if (!only && regs !== null && region !== null && !regs.includes(region)) continue;
        const data = (it.data ?? {}) as Record<string, unknown>;
        const cust = (it.custom ?? {}) as Record<string, unknown>;
        const written = columns.map((c) => {
          if (c.personal) return null; // Q469: personal columns are never loaded
          switch (c.source) {
            case 'row_no': return no;
            case 'site': return it.site_code ?? null;
            case 'region': return region === null ? null : (regionNames.get(region) ?? region);
            case 'record_type': return it.record_type ?? null;
            case 'state': return it.state ?? null;
            case 'record_id': return data.record_id ?? data.record_no ?? it.entity_id ?? null;
            case 'custom': return c.code ? (cust[c.code.replace(/^cf:/, '')] ?? cust[c.code] ?? null) : null;
            case 'field': return c.code ? (data[c.code] ?? null) : null;
            default: return null;
          }
        });
        sheet.write(n++, written);
        totals?.add(written.map((v, i) => (columns[i]!.source === 'row_no' || columns[i]!.personal ? null : v))); // a row number is not a figure to total
        no++;
      }
    }
    if (totals?.any) for (const row of totals.block()) sheet.write(n++, row, false); // bold, and not counted as data rows
    await sheet.commit();
    return { sheet: layout.sheet, part: p.key, rows: sheet.rows };
  }
}

/** The part's export regions limited to the requested regions (null = no limit). */
function intersect(a: number[] | null, b: number[] | null): number[] | null {
  if (a === null) return b;
  if (b === null) return a;
  return a.filter((x) => b.includes(x));
}

function unionRegions(list: (number[] | null)[]): number[] | null {
  if (list.some((x) => x === null)) return null;
  return [...new Set(list.flat() as number[])];
}

