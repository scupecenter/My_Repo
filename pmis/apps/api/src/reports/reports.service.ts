import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { parseIfMatch } from '../common/etag';
import { DbDoorService } from '../platform/db-door';
import { CompanyScoreService } from '../contractors/company-score.service';
import { RegistersService } from '../registers/registers.service';
import { REPORT_GROUPS, REPORTS, reportByKey, sourceKindOf, type ReportBy, type ReportDef } from './report-catalogue';
import { groupRows, joinRuns, joinSchema, type ReportRun } from './report-join';
import { assembleBoardPack, boardPackSections, boardPackSettings, type BoardPackSettings } from './board-pack.rules';
import { assembleOfficialReport, officialTemplate, pmiReportingSettings, OFFICIAL_TEMPLATES, type BusinessCaseEthicsSource, type LiveSectionRun, type PmiReportingSettings } from './pmi-reporting.rules';
import { ADVANCED_DEFAULTS, applyCalculatedFields, applyLayout, cacheKey, calculatedFieldProblem, calculatedFieldsSchema, reportLayoutSchema, runQuality, type AdvancedSettings, type RunQuality } from './report-advanced.rules';

/** One report run reads at most this many rows (the row limit of Settings > Reports caps it lower in step 5). */
const MAX_ROWS = 5000;
import { joinRuns, joinSchema } from './report-join';
import { applyCanvas, applyLayout, layoutShape } from './report-layout';
import { sortRunRows } from './report-sort';
import { isSourceKey, REPORT_GROUPS, REPORTS, reportByKey, SOURCE_PREFIX, sourceRegisterOf, type ReportBy, type ReportDef } from './report-catalogue';
import { reportHtml } from './report-html';

/** One report run reads at most this many rows (Settings > Reports sets a lower limit in step 5). */
export const MAX_ROWS = 5000;
const PAGE = 200;

const catalogueBody = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  register: z.string().trim().min(1).max(60),
  group: z.enum(['projects', 'procurement', 'quality', 'risk', 'warehouse', 'finance', 'equipment']),
  title_en: z.string().trim().min(1).max(120),
  title_ar: z.string().trim().max(120).default(''),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).default('state'),
  default_view: z.enum(['table', 'grouped', 'chart', 'cards']).default('table'),
  enabled: z.boolean().default(false),
  sort_order: z.number().int().min(0).max(10000).default(100),
  reason: z.string().trim().min(3).max(1000),
}).strict();
export interface CatalogueEntry { key: string; register: string; group: ReportDef['group']; title_en: string; title_ar: string; group_by: ReportBy; default_view: ReportDef['default_view']; enabled: boolean; sort_order: number; version?: number }

const runBody = z.object({
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  company_id: z.string().uuid().optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  join: joinSchema.optional(),
  // 11710: visual-builder calculated fields (allow-listed tree, no free text)
  // and the one saved layout applied to screen, print, export and schedule.
  calculated_fields: calculatedFieldsSchema.optional(),
  layout: reportLayoutSchema.optional(),
  // 8422/8426: the definition version this run is pinned to (null = follow
  // the approved version); it is part of the cache key, so a new version
  // never serves a snapshot of the old definition.
  definition_version: z.number().int().min(1).max(100000).optional(),
  use_cache: z.boolean().optional(),
  // Board pack only: the narrative slots (executive summary, exceptions and
  // decisions asked, outlook) the caller fills for this assembly.
  narratives: z.record(z.string().max(60), z.string().max(4000)).optional(),
  /** Sort the rows by one column of the report (0.15.1742). */
  sort_by: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
  ...layoutShape,
};
const runBody = z.object(runShape).strict();
const sendBody = z.object({ ...runShape, recipients: z.array(z.string().uuid()).min(1).max(20), note: z.string().max(500).optional() }).strict();

/** 8404: a notice to the saved contacts of a company. The same run options as a send, the contacts instead of the system users. */
const sendContactsBody = z.object({ ...runShape, contact_ids: z.array(z.string().uuid()).min(1).max(20), note: z.string().max(500).optional(), format: z.enum(['text', 'pdf', 'upload']).default('text') }).strict();
/** 8405: the switch and the file options in one save (System Admin, a reason, step-up). A key that is not sent keeps its value. */
const companySwitchBody = z.object({
  reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), text_enabled: z.boolean().optional(), attachments_enabled: z.boolean().optional(), allowed_types: z.array(z.string().max(10)).max(30).optional(),
  allow_upload: z.boolean().optional(), allow_executables: z.boolean().optional(), max_attachment_kb: z.number().int().min(100).max(10240).optional(),
}).strict();

type Col = { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date'; width?: 'narrow' | 'normal' | 'wide' };
type Item = Record<string, unknown>;
export type { ReportRun } from './report-join';
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live';
  /** The register the rows come from, so a row opens its record (drill-down); null when the rows are not register records. */
  register?: string | null;
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportBy };
  columns: Col[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  /** Cells painted by the colour rules of the run (R4): row index into `rows`, column code, colour. Absent when no rule matched or none was given. */
  /** The full column list when a canvas hides or reorders columns (R3), so the page can offer the ones left out. */
  available_columns?: Col[];
  cell_colours?: { row: number; column: string; colour: 'red' | 'amber' | 'green' }[];
  brand: { logo: boolean; header_en: string; header_ar: string };
}

const BUILT_IN: Col[] = [
  { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
  { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
  { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
  { code: 'created_at', label_en: 'Created', label_ar: 'تاريخ الإنشاء', kind: 'date' },
];

/**
 * Ready reports (Report Center). A run reads the register through RegistersService.listRecords, so the caller's view grant, regions and row rules are the
 * register screen's own: a report never shows more than the screen. Grouping, totals and the chart series are computed here from the rows read; the result is stamped
 * with the time it was read (as of) so a figure can be traced. The ranking is not a register read: it asks the K5 scoring engine for the same numbers as the
 * Companies ranking. A join reads a second ready report the same way and matches rows in memory; nothing is joined in the database.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly registers: RegistersService, private readonly score: CompanyScoreService) {}
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly registers: RegistersService, private readonly mail: MailService, private readonly score: CompanyScoreService, private readonly stepUp: StepUpService, private readonly pdf: PdfService) {}

  private async configJson(): Promise<ConfigJson> {
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`SELECT reports_config_json() AS j`);
    return r[0]!.j;
  }

  /** The formats the caller may use: a System Admin all of them; otherwise the union over the caller's active roles, where a role that is not listed keeps all formats. */
  async allowedFormats(cfg?: ReportsConfig): Promise<ReportFormat[]> {
    const c = cfg ?? (await this.configJson()).config;
    const all: ReportFormat[] = ['csv', 'pdf', 'email'];
    const admin = await this.db.tx.$queryRaw<{ a: boolean }[]>(Prisma.sql`SELECT app_actor_is_system_admin() AS a`);
    if (admin[0]?.a || Object.keys(c.formats).length === 0) return all;
    const roles = await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`
      SELECT DISTINCT r.code FROM user_role_assignments a JOIN roles r ON r.id = a.role_id
      WHERE a.user_id = app_actor() AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())`);
    if (roles.length === 0 || roles.some((r) => !(r.code in c.formats))) return all;
    return all.filter((f) => roles.some((r) => c.formats[r.code]?.includes(f)));

  /** 403 unless the caller's roles allow this format (Settings > Reports). */
  async requireFormat(f: ReportFormat): Promise<void> {
    if (!(await this.allowedFormats()).includes(f)) throw problems.forbidden('action_forbidden', 'This format is not allowed for your role (Settings > Reports).');

  /** The workspace logo (Settings > Identity) as a data URI for the PDF header, only when Settings > Reports switches it on and an enabled logo exists. */
  async logoDataUri(run: ReportRun): Promise<string | null> {
    if (!run.brand.logo) return null;
    const r = await this.db.tx.$queryRaw<{ mime: string; bytes: Buffer }[]>(Prisma.sql`SELECT mime, bytes FROM ui_asset_get('logo')`);
    const row = r[0];
    if (!row || !/^image\/(png|jpeg|webp|svg\+xml)$/.test(row.mime)) return null;
    return `data:${row.mime};base64,${Buffer.from(row.bytes).toString('base64')}`;

  /** GET /settings/reports: everyone signed in reads it (the page needs the header and the formats); the System Admin or an all-regions settings delegate changes it. */
  async getConfig() {
    const j = await this.configJson();
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const roles = await this.db.tx.$queryRaw<{ code: string; name_en: string; name_ar: string | null }[]>(Prisma.sql`SELECT code, name_en, name_ar FROM roles ORDER BY sort, code`);
    return { ...j.config, roles, reports: REPORTS.map((r) => ({ key: r.key, title_en: r.title_en, title_ar: r.title_ar })), allowed_formats: await this.allowedFormats(j.config), updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };

  async putConfig(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...config } = parse(configBody, raw);
    const unknown = config.hidden.filter((k) => !reportByKey(k) && !isSourceKey(k));
    if (unknown.length) throw problems.validation(unknown.map((k) => ({ path: '/hidden', code: 'unknown_report', message: `Not a ready report: ${k.slice(0, 40)}.` })));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_reports_config(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int)`);
    return this.getConfig();

  /** The ready reports the caller may run: the register must be one the caller can view in at least one region. */
  async library(): Promise<{ groups: { key: string; label_en: string; label_ar: string }[]; items: (Omit<ReportDef, 'register' | 'source'> & { definition_kind: 'ready'; source_kind: string; definition_version: number })[] }> {
    const items: (Omit<ReportDef, 'register' | 'source'> & { definition_kind: 'ready'; source_kind: string; definition_version: number })[] = [];
    const modules = await this.moduleOf(REPORTS.filter((r) => !r.source).map((r) => r.register));
    const pmoReady = await this.pmoEngineReady();
    const boardPack = await this.boardPackCfg();
    for (const r of REPORTS) {
      if (r.source === 'pmo_metrics' && !pmoReady) continue;
      // The board pack is its own assembled report, offered only while the
      // admin setting enables it; it is never the PMO metrics report again.
      if (r.source === 'board_pack' && !boardPack.enabled) continue;
      const mod = r.source === 'company_score' ? 'contractors' : r.source ? 'dashboard' : modules.get(r.register);
      if (!mod) continue;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      const { register: _register, source: _source, ...pub } = r;
      void _register; void _source;
      items.push({ ...pub, definition_kind: 'ready', source_kind: sourceKindOf(r), definition_version: r.definition_version ?? 1 });
    }
    for (const e of await this.catalogueEntries()) {
      if (!e.enabled || reportByKey(e.key)) continue;
      const mod = (await this.moduleOf([e.register])).get(e.register);
      if (!mod) continue;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      const { register: _r, enabled: _e, sort_order: _s, version: _v, ...pub } = e;
      void _r; void _e; void _s;
      items.push({ ...pub, definition_kind: 'ready', source_kind: 'register', definition_version: _v ?? 1 });
    }
    const taken = new Set(REPORTS.filter((r) => !r.source).map((r) => r.register));
    for (const d of await this.sourceDefs()) {
      if (cfg.hidden.includes(d.key) || taken.has(d.register)) continue;
      const mod = d.module;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      items.push({ key: d.key, group: 'sources', title_en: d.title_en, title_ar: d.title_ar, group_by: d.group_by, default_view: 'table' });
    }
    const groups = Object.entries(REPORT_GROUPS).map(([key, [label_en, label_ar]]) => ({ key, label_en, label_ar }));
    return { groups, items };
  }

  /**
   * The one definition resolver: a built-in ready report, or an enabled
   * admin catalogue entry (11010) carrying its stored definition version.
   * Designs, comparison, consistency, packs and joins resolve through here,
   * so a catalogue key works everywhere a built-in key works, and a disabled
   * or removed entry resolves nowhere.
   */
  async resolveReportDef(key: string): Promise<ReportDef | undefined> {
    const builtIn = reportByKey(key);
    if (builtIn) return { ...builtIn, definition_version: builtIn.definition_version ?? 1 };
    const entry = (await this.catalogueEntries()).find((e) => e.key === key && e.enabled);
    if (!entry) return undefined;
    return {
      key: entry.key, register: entry.register, group: entry.group,
      title_en: entry.title_en, title_ar: entry.title_ar,
      group_by: entry.group_by, default_view: entry.default_view,
      definition_version: entry.version ?? 1,
    };
  }

  /** Board pack settings (11619): off by default, read on every use. */
  async boardPackCfg(): Promise<BoardPackSettings> {
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT reports_board_pack_state() AS r`);
      return boardPackSettings(rows[0]?.r);
    } catch { return boardPackSettings(null); }
  }
  /** PMI/PRINCE2 reporting settings (12111): off by default, read on every use. */
  async pmiCfg(): Promise<PmiReportingSettings> {
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT reports_pmi_state() AS r`);
      return pmiReportingSettings(rows[0]?.r);
    } catch { return pmiReportingSettings(null); }
  }
  async pmiSettingsState() {
    const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT reports_pmi_state() AS r`);
    const cfg = pmiReportingSettings(rows[0]?.r);
    return { ...(rows[0]?.r as Record<string, unknown>), templates: OFFICIAL_TEMPLATES.map((t) => ({
      key: t.key, topic: t.topic, title_en: t.title_en, title_ar: t.title_ar,
      requires: t.requires, enabled: cfg.enabled && cfg.templates_enabled.includes(t.key),
      sections: t.sections })) };
  }
  async savePmiSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({
      enabled: z.boolean(),
      templates_enabled: z.array(z.string().max(60)).max(30),
      checkpoint_cadence: z.enum(['weekly', 'monthly', 'stage_gate']),
      exception_requires_decision: z.boolean(),
      sustainability_requires_factor_ref: z.boolean(),
      dedupe_window_hours: z.number().int().min(1).max(720),
      notify_channels: z.array(z.string().max(40)).min(1).max(8),
      ask_context_enabled: z.boolean(),
      mobile_enabled: z.boolean(),
      initiation_requires_quorum: z.boolean(),
      benefit_deviation_threshold_pct: z.number().min(0).max(1000),
      acceptance_requires_signoff: z.boolean(),
      sustainability_requires_business_case: z.boolean().optional(),
      declaration_min_rate_pct: z.number().min(0).max(100).optional(),
      supplier_min_coverage_pct: z.number().min(0).max(100).optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    for (const k of b.templates_enabled) {
      if (!officialTemplate(k)) throw problems.validation([{ path: '/templates_enabled', code: 'invalid', message: `Unknown official template: ${k}` }]);
    }
    const { reason, ...cfg } = b;
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const rows = await this.door.queryRows<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_set_reports_pmi(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
    return rows[0]!.r;
  }

  /**
   * Assemble one official PMI/PRINCE2 report (topics 8/9/10) from live runs
   * of the existing ready reports under the caller's own grants — the same
   * run door, never a parallel query. A section report the caller may not
   * run is named missing. Nothing is stored: the assembly carries its
   * lineage and dedupe key for the existing schedule/delivery carriers.
   */
  async assemblePmiReport(auth: AuthContext, raw: unknown) {
    const cfg = await this.pmiCfg();
    const b = parse(z.object({
      template_key: z.string().trim().min(1).max(60),
      project_ref: z.string().trim().min(1).max(120),
      period: z.string().trim().min(1).max(60),
      stage_ref: z.string().trim().max(120).optional(),
      tolerance_ref: z.string().trim().max(120).optional(),
      decision_ref: z.string().trim().max(120).optional(),
      region_id: z.number().int().min(1).max(99).optional(),
      narratives: z.record(z.string().max(60), z.string().max(8000)).optional(),
      metrics: z.array(z.object({
        code: z.string().trim().min(1).max(60), value: z.number(),
        unit: z.string().trim().min(1).max(40), source_ref: z.string().trim().min(1).max(200),
        factor_ref: z.string().trim().max(200).optional(),
        baseline: z.number().optional(), target: z.number().optional(),
      }).strict()).max(100).optional(),
      initiation: z.object({
        next_gate_ref: z.string().trim().max(200).optional(),
        next_gate_due: z.string().trim().max(60).optional(),
        gate_readiness_pct: z.number().min(0).max(100).optional(),
        committee_decision_refs: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
        quorum_required: z.number().int().min(0).max(1000).optional(),
        quorum_present: z.number().int().min(0).max(1000).optional(),
        benefit_planned: z.number().optional(), benefit_actual: z.number().optional(),
        benefit_unit: z.string().trim().max(40).optional(),
        benefit_source_ref: z.string().trim().max(200).optional(),
        next_checkpoint: z.string().trim().max(120).optional(),
      }).strict().optional(),
      acceptance: z.object({
        criteria_total: z.number().int().min(0).max(100000).optional(),
        criteria_met: z.number().int().min(0).max(100000).optional(),
        signoff_ref: z.string().trim().max(200).optional(),
        outstanding_defects: z.number().int().min(0).max(100000).optional(),
      }).strict().optional(),
      handover: z.object({
        receiver: z.string().trim().max(200).optional(),
        asset_refs: z.array(z.string().trim().min(1).max(300)).max(500).optional(),
        follow_on: z.string().trim().max(8000).optional(),
      }).strict().optional(),
      benefits: z.array(z.object({
        code: z.string().trim().min(1).max(60),
        planned: z.number(), actual: z.number(),
        unit: z.string().trim().min(1).max(40),
        source_ref: z.string().trim().min(1).max(200),
      }).strict()).max(200).optional(),
      ethics: z.object({
        source_ref: z.string().trim().min(1).max(300),
        declarations_total: z.number().int().min(0).max(1000000),
        declarations_complete: z.number().int().min(0).max(1000000),
        declarations_overdue_refs: z.array(z.string().max(200)).max(1000).optional(),
        conflicts_undeclared: z.number().int().min(0).max(1000000),
        conflicts_escalated: z.number().int().min(0).max(1000000),
        supplier_assessed: z.number().int().min(0).max(1000000),
        supplier_total: z.number().int().min(0).max(1000000),
      }).strict().optional(),
      governance: z.object({
        board_executive_id: z.string().trim().max(200).nullable().optional(),
        senior_user_id: z.string().trim().max(200).nullable().optional(),
        senior_supplier_id: z.string().trim().max(200).nullable().optional(),
        sponsor_lead_id: z.string().trim().max(200).nullable().optional(),
        sponsor_deputy_id: z.string().trim().max(200).nullable().optional(),
        committee_chair_id: z.string().trim().max(200).nullable().optional(),
        pmo_mode: z.enum(['controlling', 'directive']).optional(),
        directive_activated_by_admin: z.boolean().optional(),
        pm_within_stage_tolerance: z.boolean().optional(),
      }).strict().optional(),
      business_case_ref: z.string().uuid().optional(),
      issued_keys: z.array(z.string().max(300)).max(500).optional(),
    }).strict(), raw);
    const tpl = officialTemplate(b.template_key);
    const runs: Record<string, LiveSectionRun> = {};
    if (tpl && cfg.enabled && cfg.templates_enabled.includes(tpl.key)) {
      for (const s of tpl.sections) {
        if (!s.report_key || runs[s.report_key]) continue;
        try {
          const run = await this.run(auth, s.report_key, b.region_id !== undefined ? { region_id: b.region_id } : {});
          runs[s.report_key] = { report_key: s.report_key, as_of: run.as_of,
            definition_version: run.definition_version ?? 1, totals: run.totals, truncated: run.truncated };
        } catch { /* unreadable section: named missing by the assembly */ }
      }
    }
    // PMI-08 single source: read the one business case through its door
    // (ESG metrics + ethics register); aggregates are computed from it,
    // never taken from the request. Until that carrier is merged the
    // source is named unavailable instead of inventing figures.
    let businessCase: BusinessCaseEthicsSource | undefined;
    let businessCaseUnavailable = false;
    if (b.template_key === 'sustainability' && b.business_case_ref) {
      // Same read permission as the owning carrier: admin settings view or
      // the benefits register view. Without it the source is named
      // unavailable, never leaked through the definer door.
      const mayRead = await this.access.hasGrant(auth, 'admin.settings', 'view')
        || await this.access.hasGrant(auth, 'benefits_realization', 'view');
      if (!mayRead) businessCaseUnavailable = true;
      else try {
        const rows = await this.door.queryRows<{ r: unknown }[]>(
          Prisma.sql`SELECT pmo_business_case_get(${b.business_case_ref}::uuid) AS r`);
        if (rows[0]?.r) {
          businessCase = rows[0].r as BusinessCaseEthicsSource;
          try {
            const cfgRows = await this.door.queryRows<{ r: unknown }[]>(
              Prisma.sql`SELECT pmo_business_case_settings_json() AS r`);
            if (cfgRows[0]?.r) {
              businessCase = { ...businessCase,
                settings: cfgRows[0].r as BusinessCaseEthicsSource['settings'] };
            }
          } catch { /* defaults in the rules match the carrier defaults */ }
        } else businessCaseUnavailable = true;
      } catch { businessCaseUnavailable = true; }
    }
    return assembleOfficialReport(cfg, { ...b, runs,
      business_case: businessCase, business_case_unavailable: businessCaseUnavailable });
  }

  async boardPackSettingsState() {
    const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT reports_board_pack_state() AS r`);
    return rows[0]!.r;
  }
  async saveBoardPackSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({
      enabled: z.boolean(), max_sections: z.number().int().min(1).max(50),
      require_decisions_section: z.boolean(), require_exceptions_section: z.boolean(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const { reason, ...cfg } = b;
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const rows = await this.door.queryRows<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_set_reports_board_pack(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
    return rows[0]!.r;
  }

  /**
   * The caller's current grant and membership regions for one definition,
   * checked before any cached snapshot is served and again by the read
   * itself: a revoked grant or a region outside the membership scope never
   * receives a snapshot taken while the caller still held it. Returns the
   * effective region for region-scoped engines (PMO metrics, board pack):
   * the requested region inside the scope, the single membership region, or
   * null for an all-regions caller; a restricted caller who named no region
   * and holds several must name one, because an all-regions aggregate would
   * leak figures from outside the membership scope.
   */
  private async authorizeRun(auth: AuthContext, def: ReportDef, p: z.infer<typeof runBody>): Promise<number | null> {
    void auth;
    if (def.source === 'board_pack') {
      const cfg = await this.boardPackCfg();
      if (!cfg.enabled) throw new ProblemException(403, 'action_forbidden', {
        detail: 'The board pack is off in Settings > Reports > Board pack.' });
    }
    const module = def.source === 'company_score' ? 'contractors'
      : def.source ? 'dashboard'
      : (await this.moduleOf([def.register])).get(def.register);
    if (!module) throw problems.notFound();
    const regions = await this.access.requireRegions(module, 'view');
    if (p.region_id !== undefined && regions !== null && !regions.includes(p.region_id)) {
      throw new ProblemException(403, 'module_forbidden', {
        detail: 'That region is outside your membership scope.' });
    }
    if ((def.source === 'pmo_metrics' || def.source === 'board_pack') && regions !== null && p.region_id === undefined) {
      if (regions.length === 1) return regions[0]!;
      throw problems.validation([{ path: '/region_id', code: 'required', message: 'Pick a region inside your membership scope.' }]);
    }
    if (p.join) {
      const right = await this.resolveReportDef(p.join.source);
      if (!right || right.source || p.join.source === def.key) {
        throw problems.validation([{ path: '/join/source', code: 'invalid', message: 'Pick another report that reads a register (not the ranking, not this report).' }]);
      }
      const rightModule = (await this.moduleOf([right.register])).get(right.register);
      if (!rightModule) throw problems.notFound();
      const rightRegions = await this.access.requireRegions(rightModule, 'view');
      if (p.region_id !== undefined && rightRegions !== null && !rightRegions.includes(p.region_id)) {
        throw new ProblemException(403, 'module_forbidden', {
          detail: 'That region is outside your membership scope.' });
      }
    }
    return p.region_id ?? null;
  }

  async run(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const started = Date.now();
    const cfg = await this.advancedCfg();
    try {
      const p = parse(runBody, raw ?? {});
      const def = await this.resolveReportDef(key);
      if (!def) throw problems.notFound();
      // definition_version is bound to the real definition: a pin to any
      // other version is refused instead of silently serving this one.
      const version = def.definition_version ?? 1;
      if (p.definition_version !== undefined && p.definition_version !== version) {
        throw problems.validation([{ path: '/definition_version', code: 'invalid',
          message: `This report definition is version ${version}; version ${p.definition_version} is not the current definition.` }]);
      }
      // Current grants, membership regions and the advanced switches are
      // re-checked before a cached snapshot may be served.
      await this.authorizeRun(auth, def, p);
      if ((p.calculated_fields?.length ?? 0) > 0 && !cfg.calculated_enabled) {
        throw problems.validation([{ path: '/calculated_fields', code: 'disabled', message: 'Calculated fields are off in Settings > Reports > Advanced.' }]);
      }
      if (p.layout && !cfg.layout_consistency_enabled) {
        throw problems.validation([{ path: '/layout', code: 'disabled', message: 'Saved layouts are off in Settings > Reports > Advanced.' }]);
      }
      // 8426 cache/materialization: off by default; the key holds the real
      // definition version, the parameters and the caller's own scope.
      const keyHash = cfg.cache_enabled && p.use_cache !== false
        ? cacheKey({ reportKey: key, actorId: auth.user.id, definitionVersion: version, params: p as Record<string, unknown> })
        : null;
      if (keyHash) {
        const hit = await this.cacheGet(keyHash);
        if (hit) {
          const ms = Date.now() - started;
          await this.recordTelemetry(key, ms, hit.rows.length, hit.truncated, 'ok', true, ms > cfg.query_budget_ms);
          return hit;
        }
      }
      const out = await this.runInner(auth, def, p);
      const ms = Date.now() - started;
      const budgetExceeded = ms > cfg.query_budget_ms;
      out.definition_version = version;
      out.cache = { hit: false, key: keyHash ?? '', expires_at: null, budget_exceeded: budgetExceeded };
      if (cfg.quality_enabled) {
        out.quality = runQuality(out, cfg, await this.qualityBaseline(key));
        await this.recordQuality(key, out.quality);
      }
      if (keyHash && out.rows.length <= cfg.cache_max_rows) {
        out.cache.expires_at = await this.cachePut(keyHash, key, version, out, cfg.cache_ttl_seconds);
      }
      await this.recordTelemetry(key, ms, out.rows.length, out.truncated, 'ok', false, budgetExceeded);
      return out;
    } catch (e) {
      await this.recordTelemetry(key, Date.now() - started, 0, false, 'failed', false, false);
      if (cfg.quality_enabled) {
        await this.recordQuality(key, {
          score: 0, alerts: ['definition_error'], row_count: 0, baseline_rows: null,
          null_columns: [], empty: true, stale: false,
        });
      }
      throw e;
    }
  }

  /** A materialized snapshot for this exact key, or null. Never breaks a run. */
  private async cacheGet(keyHash: string): Promise<ReportRun | null> {
    try {
      const rows = await this.door.queryRows<{ r: (ReportRun & { cache_expires_at: string }) | null }[]>(
        Prisma.sql`SELECT report_cache_get(${keyHash}::text) AS r`);
      const hit = rows[0]?.r;
      if (!hit) return null;
      const { cache_expires_at, ...run } = hit;
      return {
        ...run, freshness: 'cached',
        cache: { hit: true, key: keyHash, expires_at: cache_expires_at, budget_exceeded: false },
      } as ReportRun;
    } catch { return null; }
  }

  private async cachePut(keyHash: string, key: string, version: number | null, out: ReportRun, ttlSeconds: number): Promise<string | null> {
    try {
      const snapshot = { ...out, cache: undefined, quality: undefined };
      const rows = await this.door.queryRows<{ r: { expires_at: string } }[]>(
        Prisma.sql`SELECT report_cache_put(${keyHash}::text, ${key}::text, ${version}::int, ${JSON.stringify(snapshot)}::jsonb, ${ttlSeconds}::int) AS r`);
      return rows[0]?.r.expires_at ?? null;
    } catch { return null; }
  }

  /** Recent average row count of this report: the anomaly baseline (8425). */
  private async qualityBaseline(key: string): Promise<number | null> {
    try {
      const rows = await this.door.queryRows<{ r: number | null }[]>(
        Prisma.sql`SELECT report_quality_baseline(${key}::text) AS r`);
      return rows[0]?.r ?? null;
    } catch { return null; }
  }

  /** Keep the run quality as history and alert the owner once a day (8425). Never breaks a run. */
  private async recordQuality(key: string, quality: RunQuality): Promise<void> {
      await this.door.execute(Prisma.sql`
        SELECT report_quality_record(${key}::text, ${quality.score}::int, ${JSON.stringify(quality.alerts)}::jsonb,
          ${quality.row_count}::int, ${quality.baseline_rows}::int, ${JSON.stringify(quality.null_columns)}::jsonb)`);
    } catch { /* quality monitoring never breaks a report run */ }

  /** Advanced settings (11710); defaults stand until the migration has landed. */
  async advancedCfg(): Promise<AdvancedSettings> {
      const rows = await this.door.queryRows<{ r: AdvancedSettings }[]>(Prisma.sql`SELECT reports_advanced_state() AS r`);
      return { ...ADVANCED_DEFAULTS, ...rows[0]!.r };
    } catch { return ADVANCED_DEFAULTS; }

  /** Performance telemetry: counts and durations only, never row values; never breaks a run. */
  private async recordTelemetry(key: string, ms: number, rows: number, truncated: boolean, status: 'ok' | 'failed', cacheHit = false, budgetExceeded = false): Promise<void> {
      await this.door.execute(Prisma.sql`SELECT report_run_telemetry_record(${key}::text, ${ms}::int, ${rows}::int, ${truncated}::boolean, ${status}::text, ${cacheHit}::boolean, ${budgetExceeded}::boolean)`);
    } catch { /* analytics never break a report run */ }

  private async runInner(auth: AuthContext, def: ReportDef, p: z.infer<typeof runBody>): Promise<ReportRun> {
  async run(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const p = parse(runBody, raw ?? {});
    let base = await this.runBase(auth, key, raw);
    if (p.join) base = await this.joinRun(auth, key, base, p);
    const out = applyCanvas(applyLayout(base, p.calc, p.colours), p.canvas);
    // m076 (0.15.1742): the sort applies last, so a joined (r_) or calculated column can be sorted on too; groups, totals and the chart do not depend on the row order
    const sorted = sortRunRows(out, p.sort_by, p.sort_dir);
    if (!sorted) throw problems.validation([{ path: '/sort_by', code: 'invalid', message: 'The report has no such column.' }]);
    return sorted;

  /** Join (R3 add-on): the right source is read like any report, under the caller's own access, with the same region and period; then rows are matched in memory. */
  private async joinRun(auth: AuthContext, key: string, left: ReportRun, p: z.infer<typeof runBody>): Promise<ReportRun> {
    const j = p.join!;
    const ld = await this.defOf(key);
    const rd = await this.defOf(j.source);
    if (!ld || !rd || ld.source || rd.source || j.source === key) throw problems.validation([{ path: '/join/source', code: 'invalid', message: 'Pick another source that is a register (not the ranking).' }]);
    const right = await this.runBase(auth, j.source, { ...(p.region_id !== undefined ? { region_id: p.region_id } : {}), ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) });
    const out = joinRuns(left, right, j, (await this.configJson()).config.row_limit);
    if (!out) throw problems.validation([{ path: '/join', code: 'invalid', message: 'A key column is not in its source.' }]);
    return out;

  private async runBase(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const def = await this.defOf(key);
    const cfg = (await this.configJson()).config;
    if (!def || cfg.hidden.includes(key)) throw problems.notFound();
    if (def.source === 'company_score') return this.rankingRun(auth, def, cfg, p.group_by ?? def.group_by);
    const by: ReportBy = p.group_by ?? def.group_by;
    let base: ReportRun;
    if (def.source) {
      if (p.join) throw problems.validation([{ path: '/join', code: 'invalid', message: 'This report cannot be joined.' }]);
      if (def.source === 'company_score') base = await this.rankingRun(auth, def, by);
      else if (def.source === 'sites') base = await this.sitesRun(def, p, by);
      else if (def.source === 'board_pack') base = await this.boardPackRun(auth, def, p, by);
      else if (def.source === 'trust_keys') base = await this.trustKeysRun(def, p, by);
      else base = await this.pmoMetricsRun(def, p, by);
    } else {
      // The resolved definition travels into the read: an admin catalogue
      // entry runs exactly like a built-in, never through a second lookup
      // that only knows the built-in catalogue.
      base = await this.runBase(auth, def, p, by);
      if (p.join) base = await this.joinRun(auth, def.key, base, p);
    }
    // 11710: calculated fields and the saved layout are applied once, here, so
    // the screen, the print sheet, the CSV export and a schedule payload all
    // carry the same columns and the same layout descriptor.
    const cfg = await this.advancedCfg();
    const fields = p.calculated_fields ?? [];
    if (fields.length) {
      if (!cfg.calculated_enabled) {
        throw problems.validation([{ path: '/calculated_fields', code: 'disabled', message: 'Calculated fields are off in Settings > Reports > Advanced.' }]);
      }
      const problem = calculatedFieldProblem(fields, base.columns, cfg.max_calculated_fields);
      if (problem) throw problems.validation([{ path: '/calculated_fields', code: 'invalid', message: problem }]);
      base = applyCalculatedFields(base, fields) as ReportRun;
    }
    if (p.layout && !cfg.layout_consistency_enabled) {
      throw problems.validation([{ path: '/layout', code: 'disabled', message: 'Saved layouts are off in Settings > Reports > Advanced.' }]);
    }
    return applyLayout(base, p.layout, fields) as ReportRun;
  }

  /** Join: the right source is read like any report, under the caller's own access, with the same region and period; then rows are matched in memory. */
  private async joinRun(auth: AuthContext, key: string, left: ReportRun, p: z.infer<typeof runBody>): Promise<ReportRun> {
    const j = p.join!;
    const rd = await this.resolveReportDef(j.source);
    if (!rd || rd.source || j.source === key) throw problems.validation([{ path: '/join/source', code: 'invalid', message: 'Pick another report that reads a register (not the ranking, not this report).' }]);
    const right = await this.runBase(auth, rd, { ...(p.region_id !== undefined ? { region_id: p.region_id } : {}), ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) }, rd.group_by);
    const out = joinRuns(left, right, j, MAX_ROWS);
    if (!out) throw problems.validation([{ path: '/join', code: 'invalid', message: 'A key column is not in its source.' }]);
    return out;
  }

  private async runBase(auth: AuthContext, def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const columns = await this.columnsOf(def.register);
    const rows: Item[] = [];
    let truncated = false;
    let cursor: string | null = null;
    const q: Record<string, unknown> = { limit: String(PAGE) };
    if (p.region_id !== undefined) q.region_id = String(p.region_id);
    for (;;) {
      const page: { items: unknown[]; page: { next_cursor: string | null } } = await this.registers.listRecords(auth, def.register, { ...q, ...(cursor ? { cursor } : {}) });
      for (const it of page.items as Item[]) {
        const created = it.created_at instanceof Date ? it.created_at.toISOString() : String(it.created_at ?? '');
        const day = created.slice(0, 10);
        if (p.from && day && day < p.from) continue;
        if (p.to && day && day > p.to) continue;
        // m076: the company option of the Report Center narrows the run to the records that name the company (record column external_party_id)
        if (p.company_id && String(it.external_party_id ?? '') !== p.company_id) continue;
        if (it.state === 'voided') continue;
        if (rows.length >= MAX_ROWS) { truncated = true; break; }
        rows.push(this.flat(it, created, columns));
      }
      cursor = page.page.next_cursor;
      if (!cursor || truncated) break;
    }
    return this.finish(def, p, by, columns, rows, truncated);
  }


  /** True once the PMO metrics engine (metrics dictionary, PMO-09) has landed; until then the PMO report is not offered. */
  private async pmoEngineReady(): Promise<boolean> {
    const r = await this.door.queryRows<{ ok: boolean }[]>`
      SELECT (to_regprocedure('public.pmo_metrics_json()') IS NOT NULL
        AND to_regprocedure('public.pmo_metric_value(text,integer,date)') IS NOT NULL) AS ok`;
    return r[0]?.ok === true;
  }


  /** Membership scope: the requested region intersected with the caller's
   *  dashboard regions; a restricted caller never gets an all-regions aggregate. */
  private async dashboardScope(p: z.infer<typeof runBody>): Promise<{ regions: number[] | null; effectiveRegion: number | null }> {
    const regions = await this.access.requireRegions('dashboard', 'view');
    if (p.region_id !== undefined && regions !== null && !regions.includes(p.region_id)) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'That region is outside your membership scope.' });
    }
    const effectiveRegion = p.region_id ?? (regions !== null && regions.length === 1 ? regions[0]! : null);
    if (regions !== null && effectiveRegion === null) {
      throw problems.validation([{ path: '/region_id', code: 'required', message: 'Pick a region inside your membership scope.' }]);
    }
    return { regions, effectiveRegion };
  }

  private finish(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy, columns: Col[], rows: Item[], truncated: boolean): ReportRun {
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live', register: def.register,
      params: { region_id: p.region_id ?? null, from: p.from ?? null, to: p.to ?? null, company_id: p.company_id ?? null, group_by: by },
      columns, rows, truncated, ...groupRows(columns, rows, by),
      layout: undefined as never, consistency: undefined as never,
    };
  }

  /**
   * The site portfolio: the PMIS layer itself (projects and sites), one row per site the caller may see on the
   * dashboard (dashboard view right and its regions), with the site's phase, type, batch and overall status.
   */
  /** KMS/HSM Report Center surface: key registry rows only (purpose/kid/
   * version/provider/state/expiry); no secret material ever. */
  private async trustKeysRun(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const columns: Col[] = [
      { code: 'purpose', label_en: 'Purpose', label_ar: 'الغرض', kind: 'text' },
      { code: 'kid', label_en: 'Key ID', label_ar: 'معرف المفتاح', kind: 'text' },
      { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
      { code: 'provider', label_en: 'Provider', label_ar: 'المزود', kind: 'text' },
      { code: 'key_version', label_en: 'Version', label_ar: 'الإصدار', kind: 'number' },
      { code: 'expires_at', label_en: 'Expires', label_ar: 'الانتهاء', kind: 'date' },
    ];
    const rows = await this.door.queryRows<Item[]>(Prisma.sql`
      SELECT purpose, kid, status AS state, provider, key_version,
        expires_at::text AS expires_at FROM trust_keys
      ORDER BY purpose, key_version DESC LIMIT ${MAX_ROWS + 1}`);
    return this.finish(def, p, by, columns, rows.slice(0, MAX_ROWS), rows.length > MAX_ROWS);
  }

  private async sitesRun(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const regions = await this.access.requireRegions('dashboard', 'view');
    const columns: Col[] = [
      { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
      { code: 'name', label_en: 'Site', label_ar: 'الموقع', kind: 'text' },
      { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
      { code: 'state', label_en: 'Status', label_ar: 'الحالة', kind: 'text' },
      { code: 'project_phase', label_en: 'Project phase', label_ar: 'مرحلة المشروع', kind: 'text' },
      { code: 'site_type', label_en: 'Site type', label_ar: 'نوع الموقع', kind: 'text' },
      { code: 'delivery_batch', label_en: 'Delivery batch', label_ar: 'دفعة التسليم', kind: 'text' },
      { code: 'created_at', label_en: 'Updated', label_ar: 'آخر تحديث', kind: 'date' },
    ];
    const rows = await this.door.queryRows<Item[]>(Prisma.sql`
      SELECT s.site_code, s.name, s.region_id::text AS region, s.overall_status::text AS state,
        s.project_phase, s.site_type, s.delivery_batch, s.updated_at::text AS created_at
      FROM sites s
      WHERE ${regions === null ? Prisma.sql`true` : Prisma.sql`s.region_id = ANY(${regions}::int[])`}
        AND (${p.region_id ?? null}::int IS NULL OR s.region_id = ${p.region_id ?? null}::int)
        AND (${p.from ?? null}::date IS NULL OR s.updated_at::date >= ${p.from ?? null}::date)
        AND (${p.to ?? null}::date IS NULL OR s.updated_at::date <= ${p.to ?? null}::date)
      ORDER BY s.region_id, s.site_code LIMIT ${MAX_ROWS + 1}`);
    return this.finish(def, p, by, columns, rows.slice(0, MAX_ROWS), rows.length > MAX_ROWS);
  }

  /**
   * The PMO metrics: the Report Center is the PMO Intelligence Center surface, and it consumes the one metrics
   * engine (the metrics dictionary of PMO-09) — every figure here is pmo_metric_value, the same value, formula,
   * inputs and coverage the PMO dashboard and OData datasets report. The dictionary is the single source: no
   * metric is defined or computed in the Report Center. Offered only once the engine has landed.
   */
  private async pmoMetricsRun(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    // Membership scope first: the requested region is intersected with the
    // caller's dashboard regions (the sites report is the model), and a
    // restricted caller never receives an all-regions aggregate.
    const { effectiveRegion } = await this.dashboardScope(p);
    p = { ...p, region_id: effectiveRegion ?? undefined };
    if (!(await this.pmoEngineReady())) {
      throw problems.validation([{ path: '/key', code: 'invalid', message: 'The PMO metrics engine is not installed yet.' }]);
    }
    const dict = await this.door.queryRows<{ r: { items?: Item[] } }[]>`SELECT pmo_metrics_json() AS r`;
    const items = (dict[0]?.r.items ?? []).filter((i) => i.active !== false);
    const columns: Col[] = [
      { code: 'metric', label_en: 'Metric', label_ar: 'المقياس', kind: 'text' },
      { code: 'name', label_en: 'Title', label_ar: 'العنوان', kind: 'text' },
      { code: 'state', label_en: 'Source', label_ar: 'المصدر', kind: 'text' },
      { code: 'kind', label_en: 'Kind', label_ar: 'النوع', kind: 'text' },
      { code: 'value', label_en: 'Value', label_ar: 'القيمة', kind: 'number' },
      { code: 'unit', label_en: 'Unit', label_ar: 'الوحدة', kind: 'text' },
      { code: 'coverage', label_en: 'Coverage', label_ar: 'التغطية', kind: 'text' },
      { code: 'formula', label_en: 'Formula', label_ar: 'المعادلة', kind: 'text' },
    ];
    const rows: Item[] = [];
    for (const i of items.slice(0, MAX_ROWS)) {
      const v = await this.door.queryRows<{ r: Item }[]>(Prisma.sql`
        SELECT pmo_metric_value(${String(i.key)}::text, ${p.region_id ?? null}::int, coalesce(${p.to ?? null}::date, current_date)) AS r`);
      const val = (v[0]?.r ?? {}) as Item;
      rows.push({
        metric: i.key, name: i.title_en ?? i.key, state: i.source ?? '', kind: i.kind ?? '',
        value: val.value ?? val.count ?? null, unit: i.unit ?? '',
        coverage: val.coverage_ratio ?? val.coverage ?? '', formula: i.formula ?? '',
      });
    }
    return this.finish(def, p, by, columns, rows, items.length > rows.length);
  }


  /**
   * The board pack (11619): one assembled pack over the existing ready
   * reports, never a second engine and never the PMO metrics report under
   * another name. Off by default; while disabled it is neither offered nor
   * runnable. Each section report is read under the caller's own grants and
   * membership regions, narrative slots come from the caller, and a
   * required section that cannot be read or was not written is named in
   * missing_required instead of being silently dropped.
   */
  private async boardPackRun(auth: AuthContext, def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const cfg = await this.boardPackCfg();
    if (!cfg.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The board pack is off in Settings > Reports > Board pack.' });
    }
    const { effectiveRegion } = await this.dashboardScope(p);
    const sectionDefs = boardPackSections(cfg);
    const readable = new Set((await this.library()).items.map((i) => i.key));
    const narratives = p.narratives ?? {};
    const assembly = assembleBoardPack({
      readableReportKeys: [...readable], narratives, sections: sectionDefs,
    });
    type Section = NonNullable<ReportRun['board_pack']>['sections'][number];
    const sections: Section[] = [];
    for (const [i, s] of sectionDefs.entries()) {
      const assembled = assembly.sections[i]!;
      const base: Section = {
        key: s.key, report_key: s.report_key, title_en: s.title_en, title_ar: s.title_ar,
        required: s.required, present: assembled.present,
        ...(s.report_key === null ? { narrative: narratives[s.key] ?? '' } : {}),
      };
      if (!s.report_key || !assembled.present) { sections.push(base); continue; }
      try {
        const sectionDef = await this.resolveReportDef(s.report_key);
        if (!sectionDef) { sections.push({ ...base, present: false, error: 'not_readable' }); continue; }
        const run = await this.runInner(auth, sectionDef, {
          ...(effectiveRegion !== null ? { region_id: effectiveRegion } : {}),
          ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}),
        });
        sections.push({ ...base, run: {
          key: run.key, title_en: run.title_en, title_ar: run.title_ar,
          as_of: run.as_of, totals: run.totals, truncated: run.truncated,
        } });
      } catch {
        sections.push({ ...base, present: false, error: 'not_readable' });
      }
    }
    const missing = sections.filter((s) => s.required && !s.present).map((s) => s.key);
    const columns: Col[] = [
      { code: 'section', label_en: 'Section', label_ar: 'القسم', kind: 'text' },
      { code: 'name', label_en: 'Title', label_ar: 'العنوان', kind: 'text' },
      { code: 'report_key', label_en: 'Report', label_ar: 'التقرير', kind: 'text' },
      { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
      { code: 'count', label_en: 'Records', label_ar: 'السجلات', kind: 'number' },
      { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
      { code: 'created_at', label_en: 'As of', label_ar: 'كما في', kind: 'date' },
    ];
    const rows: Item[] = sections.map((s) => ({
      section: s.key, name: s.title_en, report_key: s.report_key ?? '',
      state: s.present ? 'present' : 'missing',
      count: s.run?.totals.count ?? null,
      region: effectiveRegion === null ? '' : String(effectiveRegion),
      created_at: s.run?.as_of ?? '',
    }));
    const out = this.finish(def, { ...p, region_id: effectiveRegion ?? undefined }, by, columns, rows, false);
    out.board_pack = { settings: cfg, sections, missing_required: missing, complete: missing.length === 0 };
    return out;
  }

  /**
   * The contractor and company ranking: the first ready report. It reads the scoring engine of K5 (the same numbers as the Companies ranking and the
   * dashboard scorecard), best total first. Nothing is typed here: every figure is computed on read, so the as-of stamp is the time of the read. Needs the
   * contractors view. The band is the grouping, and its edges are read from the one thresholds store
   * (rag.thresholds, context contractor_ranking, Settings > RAG thresholds) when that context is enabled;
   * the catalogue defaults of that context (Strong from 80, Fair from 60) stand until then. No band edge
   * is hardcoded as a private rule here.
   */
  private async rankingRun(auth: AuthContext, def: ReportDef, by: ReportBy): Promise<ReportRun> {
    const r = await this.score.ranking(auth);
    const rag = await this.door.queryRows<{ v: Record<string, unknown> | null }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'rag.thresholds'`);
    const ctx = ((rag[0]?.v ?? {}) as Record<string, unknown>).contractor_ranking as { enabled?: boolean; green?: number; amber?: number } | undefined;
    const green = ctx?.enabled && typeof ctx.green === 'number' && typeof ctx.amber === 'number' && ctx.green > ctx.amber ? ctx.green : 80;
    const amber = ctx?.enabled && typeof ctx.green === 'number' && typeof ctx.amber === 'number' && ctx.green > ctx.amber ? ctx.amber : 60;
    const band = (t: number | null) => (t === null ? 'No data' : t >= green ? `Strong ${green} to 100` : t >= amber ? `Fair ${amber} to ${green - 1}` : `Weak 0 to ${amber - 1}`);
    const FACTOR_LABELS: Record<string, [string, string]> = {
      schedule: ['Schedule', 'الجدول الزمني'], quality: ['Quality', 'الجودة'], snags: ['Snags', 'الملاحظات'], delays: ['Delays', 'التأخير'],
      cost_of_delay: ['Cost of delay', 'كلفة التأخير'], completed_work: ['Completed work', 'الأعمال المنجزة'], compliance: ['Compliance', 'الالتزام'], responsiveness: ['Responsiveness', 'سرعة الاستجابة'],
    };
    const columns: Col[] = [
      { code: 'rank', label_en: 'Rank', label_ar: 'الترتيب', kind: 'text' },
      { code: 'name', label_en: 'Company', label_ar: 'الشركة', kind: 'text' },
      { code: 'total', label_en: 'Score', label_ar: 'التقييم', kind: 'text' },
      { code: 'state', label_en: 'Band', label_ar: 'الفئة', kind: 'text' },
      ...Object.keys(FACTOR_LABELS).map((f) => ({ code: f, label_en: `${FACTOR_LABELS[f]![0]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, label_ar: `${FACTOR_LABELS[f]![1]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, kind: 'text' as const })),
      { code: 'adjustment', label_en: 'Manual adjustment', label_ar: 'التعديل اليدوي', kind: 'text' },
    ];
    const rows: Item[] = r.items.slice(0, MAX_ROWS).map((s, i) => {
      const row: Item = { rank: s.total === null ? '' : String(i + 1), name: s.name, total: s.total === null ? '' : String(s.total), state: band(s.total), adjustment: s.adjustment ? `${s.adjustment.points > 0 ? '+' : ''}${s.adjustment.points}` : '' };
      for (const f of s.factors) row[f.factor] = f.value === null ? '' : String(f.value);
      return row;
    });
    const groups = new Map<string, number>();
    for (const x of rows) groups.set(String(x.state), (groups.get(String(x.state)) ?? 0) + 1);
    const list = [...groups.entries()].map(([k, n]) => ({ key: k, label: k, count: n, sums: {} as Record<string, number> })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: r.as_of, freshness: 'live',
      params: { region_id: null, from: null, to: null, company_id: null, group_by: by },
      columns, rows, truncated: r.items.length > rows.length, groups: list, totals: { count: rows.length, sums: {} },
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
      layout: undefined as never, consistency: undefined as never,
    };
  }

  /** Built-in columns, then the register's list columns (active, shown in the list), numbers marked so they total. */
  private async columnsOf(register: string): Promise<Col[]> {
    const rf = await this.door.queryRows<{ code: string; label_en: string; label_ar: string | null; field_type: string }[]>(Prisma.sql`
      SELECT code, label_en, label_ar, field_type FROM register_fields
      WHERE register_key = ${register} AND is_active AND in_list AND NOT derived ORDER BY sort_order, code LIMIT 12`);
    const extra = rf.map((f): Col => ({
      code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? f.label_en,
      kind: f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : 'text',
    }));
    const seen = new Set(BUILT_IN.map((c) => c.code));
    return [...BUILT_IN, ...extra.filter((c) => !seen.has(c.code))];
  }

  private flat(it: Item, created: string, columns: Col[]): Record<string, unknown> {
    const data = (it.data ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      if (c.code === 'site_code') out[c.code] = it.site_code ?? null;
      else if (c.code === 'region') out[c.code] = it.region_id ?? null;
      else if (c.code === 'state') out[c.code] = it.state ?? null;
      else if (c.code === 'created_at') out[c.code] = created;
      else out[c.code] = data[c.code] ?? null;
    }
    out.record_type = it.record_type ?? null;
    out.external_party_id = it.external_party_id ?? null;
    out.id = it.id ?? it.entity_id ?? null;
    return out;
  }

  /** The source definitions (R2): every enabled, active register with a view module, as a report keyed src_<register>. Grants are applied by the caller (library) or by the list service (run). */
  private async sourceDefs(only?: string): Promise<(ReportDef & { module: string })[]> {
    const rows = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions
      WHERE is_active AND enabled AND kind = 'register' ${only ? Prisma.sql`AND register_key = ${only}` : Prisma.empty} ORDER BY sort_order, register_key`);
    return rows.map((r) => ({ key: `${SOURCE_PREFIX}${r.register_key}`, register: r.register_key, module: r.module_key, group: 'sources' as const, title_en: r.name_en, title_ar: r.name_ar ?? r.name_en, group_by: 'state' as const, default_view: 'table' as const }));
  }

  /** A ready report of the catalogue, or a data source report (src_<register>) when that register is enabled; undefined otherwise. */
  async defOf(key: string): Promise<ReportDef | undefined> {
    const ready = reportByKey(key);
    if (ready) return ready;
    const reg = sourceRegisterOf(key);
    if (!reg) return undefined;
    const d = (await this.sourceDefs(reg))[0];
    if (!d) return undefined;
    const { module: _m, ...def } = d;
    void _m;
    return def;
  }

  private async moduleOf(keys: string[]): Promise<Map<string, string>> {
    const rows = await this.door.queryRows<{ register_key: string; module_key: string }[]>(Prisma.sql`
      SELECT register_key, module_key FROM register_definitions WHERE register_key = ANY(${keys}::text[])`);
    return new Map(rows.map((r) => [r.register_key, r.module_key]));
  }

  /** Admin catalogue (11010): entries over the same report_key, off by default. */
  async catalogueEntries(): Promise<CatalogueEntry[]> {
    try {
      const rows = await this.door.queryRows<{ r: { items: CatalogueEntry[] } }[]>(Prisma.sql`SELECT report_catalogue_list() AS r`);
      return rows[0]?.r.items ?? [];
    } catch { return []; }
  }
  async catalogueList() { return { items: await this.catalogueEntries() }; }
  async catalogueSave(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const { reason, ...item } = parse(catalogueBody, raw);
    if (reportByKey(item.key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'That key is a built-in report.' }]);
    const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT admin_save_report_catalogue_entry(${JSON.stringify(item)}::jsonb, ${reason}::text) AS r`);
    return rows[0]!.r;
  }
  async catalogueRemove(auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    await this.door.execute(Prisma.sql`SELECT admin_remove_report_catalogue_entry(${key}::text, ${b.reason}::text)`);
  }
}
