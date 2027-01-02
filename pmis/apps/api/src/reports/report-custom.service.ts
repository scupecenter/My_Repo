import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService, type DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { DbDoorService } from '../platform/db-door';
import { AskService } from '../ask/ask.service';
import { RegistersService } from '../registers/registers.service';
import { ReportsService } from './reports.service';
import {
  CUSTOM_DEFAULTS, PLC_EVENTS, REPORT_PERMISSION_ACTIONS, REPORT_QC_DEFAULTS, applyAskDraftPatch,
  applyDefinition, applyParameters, askDraftContextFilters, askVisibility, assertCited,
  citationsForRun, csvCell, customDefinitionSchema, dataChangeDecisionAllowed, dataChangeNeedsMakerChecker,
  dataChangeProblem, diffDefinitions, drillRows, exportAppendix, mobileMini, narrativeFromRun, nextCronRun,
  PLC_SURFACES, correctionRoute, officialReportRows, permissionMatrix,
  plcExportAllowed, plcGateApprovalAllowed, plcOfflineProblems, plcReportVersionProblems,
  plcRetentionDecision, plcShareLinkUsable, plcSurfaceVisible, plcSyncPlan, plcWebhookPayload,
  qcRun, quarantineQueue, queryPlan, resultDiff,
  type CustomDefinition, type CustomSettings, type ReportPermission,
} from './report-custom.rules';
import { dueObligationAlerts } from './contract-field-ai.rules';
import { coverageResult, evidenceGate, fieldSyncDecision, photoQcSignals } from './report-ai-evidence.rules';
const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
const settingsBody = z.object({
  custom_enabled: z.boolean(), ask_visible: z.boolean(), ask_contextual: z.boolean(),
  ask_position: z.enum(['auto', 'header', 'navigation']).default('auto'),
  ask_size: z.enum(['compact', 'standard', 'large']).default('standard'),
  ask_shortcut: z.string().trim().min(1).max(20).default('ctrl+/'),
  ask_excluded_surfaces: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
  ask_mobile_position: z.enum(['bottom', 'navigation', 'hidden']).default('bottom'),
  max_versions: z.number().int().min(1).max(500), max_definitions_per_owner: z.number().int().min(1).max(1000),
  max_rows: z.number().int().min(10).max(5000), require_maker_checker: z.boolean(),
  bulk_threshold: z.number().int().min(1).max(10000), data_change_enabled: z.boolean(),
  share_enabled: z.boolean(), schedule_enabled: z.boolean(), export_appendix: z.boolean(),
  snapshot_retention_days: z.number().int().min(1).max(3650),
  mobile_mini_rows: z.number().int().min(1).max(100), mobile_mini_columns: z.number().int().min(1).max(12),
  citation_required: z.literal(true), qc_block_publish: z.boolean(),
  sensitive_fields: z.array(z.string().max(80)).max(100),
  drill_enabled: z.boolean().default(true),
  data_change_expiry_hours: z.number().int().min(1).max(8760).default(72),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const saveBody = z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(120),
  definition: customDefinitionSchema, shared: z.boolean().default(false), note: z.string().max(500).optional() }).strict();
const previewBody = z.object({ mirror_preview: z.record(z.string(), z.unknown()).optional(),
  definition: customDefinitionSchema,
  version: z.number().int().min(1).optional(), lang: z.enum(['ar','en']).default('ar'),
  parameters: z.record(z.string().max(60),
    z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
  // PLC/QC preview inputs: evaluated against this run, never stored. The
  // quarantine list is the caller's declared QC state for these rows; the
  // offline entry and webhook ids are checked exactly as the field/webhook
  // doors would check them.
  quarantine: z.array(z.object({ record_id: z.string().min(1).max(120),
    reason: z.string().max(500), owner: z.string().max(120),
    state: z.enum(['quarantined', 'released', 'corrected', 'rejected']),
    quarantined_at: z.string().datetime(), sla_hours: z.number().min(0).max(8760),
    decided_by: z.string().max(120).optional(), decision_note: z.string().max(500).optional(),
  }).strict()).max(500).optional(),
  offline_entry: z.object({ kind: z.string().min(1).max(60), encrypted: z.boolean(),
    user_id: z.string().max(120), device_id: z.string().max(120),
    expires_at: z.string().datetime(), fingerprint: z.string().max(200),
    location: z.unknown().optional(), location_permission: z.boolean().optional(),
  }).strict().optional(),
  webhook: z.object({ event: z.enum(PLC_EVENTS), project_id: z.string().uuid(),
    plc_version_id: z.string().uuid() }).strict().optional(),
  // Evidence preview inputs on this same preview door: evaluated, never stored.
  obligations: z.array(z.object({
    key: z.string().min(1).max(120),
    kind: z.enum(['expiry', 'renewal', 'guarantee', 'payment']),
    due: z.string().datetime(), extraction_approved_by: z.string().max(200).optional(),
    citation_page: z.number().int().min(0),
  }).strict()).max(500).optional(),
  obligation_within_days: z.number().int().min(0).max(3650).optional(),
  photo_visit: z.object({
    photo: z.object({ id: z.string().min(1).max(120), content_hash: z.string().min(1).max(200),
      lat: z.number().nullable(), lng: z.number().nullable(),
      taken_at: z.string().datetime().nullable(), quality_score: z.number().nullable() }).strict(),
    visit: z.object({ lat: z.number(), lng: z.number(),
      starts_at: z.string().datetime(), ends_at: z.string().datetime(),
      known_hashes: z.array(z.string().max(200)).max(500) }).strict(),
  }).strict().optional(),
  coverage: z.object({
    cells: z.array(z.object({ id: z.string().min(1).max(120), covered: z.boolean() }).strict()).max(5000),
    source: z.string().max(500), as_of: z.string().datetime(),
    assumptions: z.array(z.string().max(500)).max(50),
    uncertainty_pct: z.number().nullable().optional(),
  }).strict().optional(),
}).strict();
const askDraftBody = z.object({
  question: z.string().trim().min(2).max(2000),
  lang: z.enum(['ar','en']).default('ar'),
  draft_id: z.string().uuid().optional(),
  expected_version: z.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  definition: customDefinitionSchema.optional(),
  patch: z.object({
    columns: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)).max(60).optional(),
    filters: customDefinitionSchema.shape.filters.optional(),
    group_by: z.enum(['state','region','record_type','site_code']).nullable().optional(),
    title_en: z.string().trim().min(1).max(120).optional(),
    title_ar: z.string().trim().max(120).optional(),
  }).strict().default({}),
  history: z.array(z.object({ role: z.enum(['question','answer']),
    text: z.string().max(8000) }).strict()).max(40).optional(),
}).strict();
const drillBody = previewBody.extend({
  group_key: z.string().max(200).nullable().default(null),
  column: z.string().max(80).optional() }).strict();
const scheduleBody = z.object({ cron: z.string().trim().min(1).max(120),
  timezone: z.string().trim().min(1).max(60).default('Africa/Tripoli'),
  format: z.enum(['pdf','xlsx','csv']).default('pdf'), enabled: z.boolean().default(true),
  recipients: z.array(z.string().uuid()).max(50).default([]) }).strict();
const proposeBody = z.object({ register_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  record_id: z.string().uuid(), field: z.string().trim().min(1).max(80), after: z.unknown(),
  reason: z.string().trim().min(3).max(1000) }).strict();
/**
 * Customized Reports service (11720). Preview runs the ready report under the
 * caller's own grants, applies the definition deterministically, and returns
 * table + chart + narrative from that one run with a citation per number and
 * the executed query plan. Six permissions are checked separately; publishing
 * a report is not approving data. Data changes are proposals first and are
 * executed only through RegistersService.update (the domain command), with
 * before-value conflict check, QC, maker-checker and rollback proposal.
 */
@Injectable()
export class ReportCustomService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService,
    private readonly reports: ReportsService, private readonly registers: RegistersService,
    @Optional() private readonly ask?: AskService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.door.queryRows<{ r: T }[]>(sql); return rows[0]!.r;
  }
  async settings(): Promise<CustomSettings & { version?: number; can_edit?: boolean }> {
    try { const s = await this.one<Record<string, unknown>>(Prisma.sql`SELECT reports_custom_state() AS r`);
      return { ...CUSTOM_DEFAULTS, ...(s as object) } as CustomSettings & { version?: number; can_edit?: boolean };
    } catch { return { ...CUSTOM_DEFAULTS }; }
  }
  async saveSettings(ifMatch: string | undefined, raw: unknown) {
    const { reason, ...body } = parse(settingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    return this.one(Prisma.sql`SELECT admin_set_reports_custom(${JSON.stringify(body)}::jsonb, ${reason}::text, ${parseIfMatch(ifMatch)}::int) AS r`);
  }
  private async require(auth: AuthContext, need: ReportPermission): Promise<void> {
    if (await this.access.isSystemAdmin()) return;
    if (!(await this.access.hasGrant(auth, 'reports', REPORT_PERMISSION_ACTIONS[need] as DbAction)))
      throw new ProblemException(403, 'action_forbidden', {
        detail: `You need the separate reports permission: ${need}. Holding another report permission does not grant it.` });
  }
  private async requireAny(auth: AuthContext, needs: ReportPermission[]): Promise<void> {
    if (await this.access.isSystemAdmin()) return;
    for (const need of needs)
      if (await this.access.hasGrant(auth, 'reports', REPORT_PERMISSION_ACTIONS[need] as DbAction)) return;
    throw new ProblemException(403, 'action_forbidden', {
      detail: `You need one of the separate reports permissions: ${needs.join(', ')}.` });
  }
  async grants(auth: AuthContext): Promise<string[]> {
    const out: string[] = [];
    for (const action of Object.values(REPORT_PERMISSION_ACTIONS))
      if (await this.access.hasGrant(auth, 'reports', action as DbAction)) out.push(action);
    return out;
  }
  async askPresence(auth: AuthContext, surface = 'report_center', formFactor?: string) {
    const cfg = await this.settings(); const grants = await this.grants(auth);
    const regions = await this.access.regions('reports', 'view');
    return { ...askVisibility({ cfg, grants, regions, surface, formFactor }), surface,
      permissions: grants, permission_matrix: permissionMatrix() };
  }
  async preview(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'read');
    return this.previewInner(auth, raw);
  }
  /**
   * One Ask round over ONE report draft definition, by reference and version.
   * The first round creates the draft (draft permission); every later round
   * loads that same definition, checks the expected version, applies the
   * round's columns/filters/grouping patch to it (edit_definition permission)
   * and saves it as the next version — never a second definition, never a
   * publish, never a source-data write. The question itself goes to the one
   * shared Ask service (its switch, caps, audit and scope) with the draft as
   * its context entity; while Ask is off there is no fallback engine, the
   * draft preview still answers from the definition alone. Table, chart and
   * narrative come from the one preview run of the saved version, so a round
   * that changes a filter moves all three together. Permissions stay
   * separate: read to preview, draft to create, edit_definition to edit;
   * publish/propose_data/approve_data are neither required nor granted.
   */
  async askDraft(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'read');
    const b = parse(askDraftBody, raw); const cfg = await this.settings();
    if (!cfg.custom_enabled) throw new ProblemException(403, 'action_forbidden',
      { detail: 'Customized reports are off in Settings > Reports.' });
    let base: CustomDefinition; let name = b.name;
    if (b.draft_id) {
      let found: { id: string; name: string; kind: string; definition: CustomDefinition; version: number; mine: boolean };
      try {
        found = await this.one(Prisma.sql`SELECT report_custom_visible_definition(${b.draft_id}::uuid) AS r`);
      } catch (e) { throw mapDbError(e) ?? e; }
      if (!found.mine) throw new ProblemException(403, 'action_forbidden',
        { detail: 'That draft is shared read-only; Ask rounds edit only your own draft.' });
      if (found.kind !== 'draft') throw new ProblemException(409, 'precondition_failed',
        { detail: 'Ask rounds edit a draft only; a published or template definition is never changed or unpublished by a round.' });
      if (b.expected_version !== undefined && b.expected_version !== found.version)
        throw new ProblemException(409, 'precondition_failed',
          { detail: `The draft is at version ${found.version}, not ${b.expected_version}. Reload it before the next round.` });
      base = parse(customDefinitionSchema, found.definition); name = name ?? found.name;
    } else {
      if (!b.definition) throw problems.validation([{ path: '/definition', code: 'required',
        message: 'The first Ask round needs a draft definition; later rounds send draft_id.' }]);
      base = b.definition; name = name ?? base.title_en;
    }
    const next = applyAskDraftPatch(base, b.patch);
    const saved = await this.save(auth, { ...(b.draft_id ? { id: b.draft_id } : {}),
      name, definition: next, shared: false,
      note: `Ask draft round: ${b.question.slice(0, 200)}` }) as
      { id: string; name: string; version: number; status: string; definition: CustomDefinition };
    const preview = await this.previewInner(auth,
      { definition: saved.definition ?? next, version: saved.version, lang: b.lang });
    let ask: Record<string, unknown> = { enabled: false, engine: 'off' };
    if (this.ask) {
      const features = await this.ask.features().catch(() => null);
      if (features?.enabled === true) {
        try {
          ask = { enabled: true, ...(await this.ask.ask(auth, { question: b.question,
            context: { surface: 'report_center', screen: next.report_key,
              entity: { kind: 'report_custom_definition', id: saved.id, label: saved.name },
              filters: askDraftContextFilters(next), locale: b.lang },
            ...(b.history?.length ? { history: b.history } : {}) })) };
        } catch (e) {
          ask = { enabled: true, engine: 'unavailable',
            detail: e instanceof ProblemException ? String(e.message) : 'Ask could not answer this round.' };
        }
      }
    }
    return { ...preview, ask, published: false,
      draft: { id: saved.id, version: saved.version, name: saved.name, kind: 'draft',
        status: saved.status, shared: false, definition: saved.definition ?? next } };
  }
  /**
   * The preview itself, without the reports read permission: publishing and
   * snapshotting run their QC through here, so a publisher who holds the
   * publish permission but not read is not blocked by a permission the
   * publish door never asked for. The figures still come from a run under
   * the caller's own register grants and membership regions.
   */
  private async previewInner(auth: AuthContext, raw: unknown) {
    const b = parse(previewBody, raw); const cfg = await this.settings();
    if (!cfg.custom_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Customized reports are off in Settings > Reports.' });
    if (b.version !== undefined) {
      // A pinned version must be a real saved version of a definition over
      // this report that the caller may see, never a free number.
      const ok = await this.one<boolean>(Prisma.sql`SELECT report_custom_version_exists(${b.definition.report_key}::text, ${b.version}::int) AS r`);
      if (!ok) throw problems.validation([{ path: '/version', code: 'invalid',
        message: 'That definition version does not exist for this report.' }]);
    }
    const narrowed = applyParameters(b.definition, b.parameters ?? b.definition.parameters);
    const def: CustomDefinition = { ...narrowed, limit: Math.min(narrowed.limit, cfg.max_rows) };
    const plan = queryPlan(def, b.version ?? null);
    const base = await this.reports.run(auth, def.report_key, {
      ...(def.scope.region_id ? { region_id: def.scope.region_id } : {}),
      ...(def.scope.company_id ? { company_id: def.scope.company_id } : {}),
      ...(def.period.from ? { from: def.period.from } : {}),
      ...(def.period.to ? { to: def.period.to } : {}),
      ...(def.group_by ? { group_by: def.group_by } : {}),
      ...(def.calculated_fields?.length ? { calculated_fields: def.calculated_fields } : {}),
      ...(def.layout ? { layout: def.layout } : {}),
    });
    const run = applyDefinition(base, def);
    const executedPlan = { ...plan, executed: true, actual_rows: run.totals.count };
    const citations = citationsForRun(run, def, executedPlan);
    const firstAgg = def.aggregations[0];
    run.chart = { ...run.chart, series: run.chart.series.map((s) => ({ ...s,
      citation_id: citations.find((c) => c.drill.group_key !== null
        && (run.groups.find((g) => g.key === c.drill.group_key)?.label ?? '') === s.label
        && c.metric === (firstAgg ? `${firstAgg.fn}_${firstAgg.column}` : 'count'))?.id })) };
    const narrative = narrativeFromRun(run, citations, b.lang);
    const cited = assertCited(narrative, citations);
    if (!cited.ok) throw new ProblemException(422, 'validation_failed', {
      detail: `Narrative blocked: uncited number(s) ${cited.uncited.join(', ')}.` });
    const plcRows = run.rows.filter((r) => typeof r.plc_version_id === 'string')
      .map((r) => ({ plc_version_id: String(r.plc_version_id) }));
    const official = officialReportRows(
      run.rows.filter((r) => typeof r.record_id === 'string')
        .map((r) => ({ record_id: String(r.record_id) })), b.quarantine ?? []);
    const grants = await this.grants(auth);
    return { definition: def, plan: executedPlan, run, chart: run.chart, narrative, citations,
      qc: qcRun(run, cfg), qc_defaults: REPORT_QC_DEFAULTS, mobile: mobileMini(run, cfg),
      plc_version_problems: plcReportVersionProblems(plcRows),
      official_row_ids: official.included.map((r) => r.record_id),
      quarantined_row_ids: official.excluded_ids,
      plc_offline_problems: b.offline_entry ? plcOfflineProblems(b.offline_entry, new Date()) : null,
      plc_webhook_payload: b.webhook
        ? plcWebhookPayload(b.webhook.event, { project_id: b.webhook.project_id,
            plc_version_id: b.webhook.plc_version_id }) : null,
      permission_matrix: permissionMatrix(),
      plc_surfaces: PLC_SURFACES.map((def) => ({ ...def,
        visible: plcSurfaceVisible(def, { enabled: cfg.custom_enabled }, grants) })),
      quarantine_queue: quarantineQueue(b.quarantine ?? [], new Date().toISOString()),
      obligation_alerts: b.obligations
        ? dueObligationAlerts(b.obligations, new Date().toISOString(),
            b.obligation_within_days ?? 30) : null,
      photo_qc_signals: b.photo_visit
        ? photoQcSignals(b.photo_visit.photo, b.photo_visit.visit) : null,
      coverage_result: b.coverage
        ? coverageResult(b.coverage, new Date().toISOString()) : null,
      export_appendix: cfg.export_appendix ? exportAppendix(run, citations, executedPlan) : null,
      mirror_preview: b.mirror_preview ? (() => { const mp = b.mirror_preview; return {
        fieldSyncDecision: 'fieldSyncDecision' in mp ? mirrorOk(fieldSyncDecision(...(mp.fieldSyncDecision as Parameters<typeof fieldSyncDecision>))) : null,
        evidenceGate: 'evidenceGate' in mp ? mirrorOk(evidenceGate(...(mp.evidenceGate as Parameters<typeof evidenceGate>))) : null,
        plcRetentionDecision: 'plcRetentionDecision' in mp ? mirrorOk(plcRetentionDecision(...(mp.plcRetentionDecision as Parameters<typeof plcRetentionDecision>))) : null,
        plcGateApprovalAllowed: 'plcGateApprovalAllowed' in mp ? mirrorOk(plcGateApprovalAllowed(...(mp.plcGateApprovalAllowed as Parameters<typeof plcGateApprovalAllowed>))) : null,
        plcShareLinkUsable: 'plcShareLinkUsable' in mp ? mirrorOk(plcShareLinkUsable(...(mp.plcShareLinkUsable as Parameters<typeof plcShareLinkUsable>))) : null,
        plcSyncPlan: 'plcSyncPlan' in mp ? mirrorOk(plcSyncPlan(...(mp.plcSyncPlan as Parameters<typeof plcSyncPlan>))) : null,
        plcExportAllowed: 'plcExportAllowed' in mp ? mirrorOk(plcExportAllowed(...(mp.plcExportAllowed as Parameters<typeof plcExportAllowed>))) : null,
      }; })() : null,
      kind_label: def.kind, approval_kind: null };
  }
  /** Visible query plan before execution (heavy/sensitive runs are reviewed first). */
  async plan(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'read');
    const b = parse(previewBody, raw); const cfg = await this.settings();
    if (!cfg.custom_enabled) throw new ProblemException(403, 'action_forbidden',
      { detail: 'Customized reports are off in Settings > Reports.' });
    const narrowed = applyParameters(b.definition, b.parameters ?? b.definition.parameters);
    const def: CustomDefinition = { ...narrowed, limit: Math.min(narrowed.limit, cfg.max_rows) };
    return { definition: def, plan: queryPlan(def, b.version ?? null), executed: false };
  }
  /** Drill-down: the records composing a cited total/group, in the caller's scope. */
  async drill(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'read');
    const cfg = await this.settings();
    if (!cfg.drill_enabled) throw new ProblemException(403, 'action_forbidden',
      { detail: 'Drill-down is off in Settings > Reports > Custom.' });
    const b = parse(drillBody, raw);
    const prev = await this.previewInner(auth, { definition: b.definition, version: b.version, lang: b.lang, parameters: b.parameters });
    const d = drillRows(prev.run, prev.definition, b.group_key);
    const citation = prev.citations.find((c) => c.drill.group_key === b.group_key
      && (!b.column || c.metric === b.column || c.drill.column === b.column)) ?? null;
    return { group_key: b.group_key, column: b.column ?? null, rows: d.rows,
      count: d.count, sums: d.sums, aggregates: d.aggregates, truncated: d.truncated,
      citation, plan: prev.plan, qc: prev.qc,
      reconciles: citation ? citation.record_count === d.count : null };
  }
  async list(auth: AuthContext) { await this.require(auth, 'read');
    return this.one(Prisma.sql`SELECT report_custom_list() AS r`); }
  async save(auth: AuthContext, raw: unknown) {
    const b = parse(saveBody, raw); await this.require(auth, b.id ? 'edit_definition' : 'draft');
    const cfg = await this.settings();
    if (b.shared && !cfg.share_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Sharing is off in Settings > Reports.' });
    try {
      return await this.one(Prisma.sql`SELECT report_custom_save(${JSON.stringify({
        ...(b.id ? { id: b.id } : {}), name: b.name, kind: b.definition.kind,
        definition: b.definition, shared: b.shared, note: b.note ?? null })}::jsonb) AS r`);
    } catch (e) { throw mapDbError(e) ?? e; }
  }
  async publish(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'publish');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      shared: z.boolean().optional() }).strict(), raw ?? {});
    const cfg = await this.settings();
    if (b.shared === true && !cfg.share_enabled) throw new ProblemException(403, 'action_forbidden', {
      detail: 'Sharing is off in Settings > Reports; publishing does not share.' });
    // Owner (or System Admin) only, fetched without the read permission:
    // publish is its own permission and QC must not demand read as well.
    let found: { id: string; definition: CustomDefinition; shared: boolean };
    try {
      found = await this.one(Prisma.sql`SELECT report_custom_for_publish(${id}::uuid) AS r`);
    } catch (e) { throw mapDbError(e) ?? e; }
    if (cfg.qc_block_publish) {
      const prev = await this.previewInner(auth, { definition: found.definition, lang: 'en' });
      if (!prev.qc.ok) throw new ProblemException(422, 'validation_failed', {
        detail: `Publish blocked by QC: ${prev.qc.issues.filter((i) => i.severity === 'block').map((i) => i.detail).join(' ')}` });
    }
    try {
      const out = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_custom_publish(${id}::uuid, ${b.reason}::text, ${b.shared ?? null}::boolean) AS r`);
      return { ...out, approval_kind: 'report_publish' };
    } catch (e) { throw mapDbError(e) ?? e; }
  }
  async versions(auth: AuthContext, id: string) { await this.require(auth, 'read');
    return this.one(Prisma.sql`SELECT report_custom_versions_json(${id}::uuid) AS r`); }
  async diff(auth: AuthContext, id: string, from: number, to: number) {
    const v = await this.versions(auth, id) as { items: { version: number; definition: CustomDefinition }[] };
    const a = v.items.find((x) => x.version === from); const b = v.items.find((x) => x.version === to);
    if (!a || !b) throw problems.notFound();
    const [pa, pb] = [await this.previewInner(auth, { definition: a.definition, lang: 'en' }),
      await this.previewInner(auth, { definition: b.definition, lang: 'en' })];
    return { from, to, definition_diff: diffDefinitions(a.definition, b.definition),
      result_diff: resultDiff(pa.run, pb.run),
      before: { plan: pa.plan, citations: pa.citations, qc: pa.qc },
      after: { plan: pb.plan, citations: pb.citations, qc: pb.qc } };
  }
  async rollback(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'edit_definition');
    const b = parse(z.object({ version: z.number().int().min(1) }).strict(), raw ?? {});
    try { return await this.one(Prisma.sql`SELECT report_custom_rollback(${id}::uuid, ${b.version}::int) AS r`); }
    catch (e) { throw mapDbError(e) ?? e; }
  }
  async schedule(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'edit_definition'); const cfg = await this.settings();
    if (!cfg.schedule_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Scheduling is off in Settings > Reports.' });
    const b = parse(scheduleBody, raw ?? {});
    const next = b.enabled ? nextCronRun(b.cron, b.timezone) : null;
    if (b.enabled && !next) throw problems.validation([{ path: '/cron', code: 'invalid',
      message: 'That cron expression or timezone has no slot within a year.' }]);
    return this.one(Prisma.sql`SELECT report_custom_schedule(${id}::uuid,
      ${JSON.stringify({ ...b, export_appendix: cfg.export_appendix })}::jsonb, ${next}::timestamptz) AS r`);
  }
  async snapshot(auth: AuthContext, id: string) {
    await this.require(auth, 'draft');
    let found: { id: string; definition: CustomDefinition };
    try {
      found = await this.one(Prisma.sql`SELECT report_custom_visible_definition(${id}::uuid) AS r`);
    } catch (e) { throw mapDbError(e) ?? e; }
    const prev = await this.previewInner(auth, { definition: { ...found.definition, kind: 'snapshot' }, lang: 'en' });
    try {
      return await this.one(Prisma.sql`SELECT report_custom_snapshot(${id}::uuid,
        ${JSON.stringify(prev.run)}::jsonb, ${JSON.stringify(prev.citations)}::jsonb) AS r`);
    } catch (e) { throw mapDbError(e) ?? e; }
  }
  async exportReport(auth: AuthContext, raw: unknown) {
    const b = parse(previewBody.extend({ format: z.enum(['csv','json']).default('csv') }).strict(), raw);
    const prev = await this.preview(auth, { definition: b.definition, version: b.version, lang: b.lang, parameters: b.parameters });
    if (b.format === 'json') return { format: 'json', run: prev.run, chart: prev.chart,
      narrative: prev.narrative, citations: prev.citations, plan: prev.plan, qc: prev.qc,
      export_appendix: prev.export_appendix };
    const head = prev.run.columns.map((c) => csvCell(c.code)).join(',');
    const lines = prev.run.rows.map((r) => prev.run.columns.map((c) => csvCell(r[c.code])).join(','));
    return { format: 'csv', content: [head, ...lines, '', prev.export_appendix ?? ''].join('\n') };
  }
  async remove(auth: AuthContext, id: string): Promise<void> {
    await this.require(auth, 'edit_definition');
    await this.door.execute(Prisma.sql`SELECT report_custom_remove(${id}::uuid)`);
  }
  async proposeDataChange(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'propose_data'); const b = parse(proposeBody, raw); const cfg = await this.settings();
    const record = await this.registers.get(auth, b.register_key, b.record_id);
    const data = (record.data ?? record) as Record<string, unknown>; const before = data[b.field] ?? null;
    // One proposal is one record: the affected count is server-counted, never caller-claimed.
    const input = { register_key: b.register_key, record_id: b.record_id, field: b.field, before, after: b.after, reason: b.reason, bulk_count: 1 };
    const problem = dataChangeProblem(input, cfg);
    if (problem) throw new ProblemException(422, 'validation_failed', { detail: problem });
    const proposed = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_data_change_propose(${JSON.stringify({ ...input,
      sensitive: cfg.sensitive_fields.includes(b.field),
      qc: { ok: true, checks: ['before_value_read_under_caller_grants','no_delete','reason_present'] } })}::jsonb) AS r`);
    return { ...proposed, approval_kind: 'data_change',
      correction_route: correctionRoute(b.reason),
      diff: [{ register_key: b.register_key, record_id: b.record_id, field: b.field, before, after: b.after }],
      impact: { affected_records: 1, sensitive: cfg.sensitive_fields.includes(b.field),
        maker_checker_required: cfg.require_maker_checker
          && cfg.sensitive_fields.includes(b.field) },
      expires_at: new Date(Date.now() + cfg.data_change_expiry_hours * 3600_000).toISOString() };
  }
  async listDataChanges(auth: AuthContext) {
    // The approver must see the proposals awaiting a decision: approve_data
    // alone (without read) lists them, and the database door shows a
    // proposal to its proposer, its approver, an approve_data holder and a
    // System Admin.
    await this.requireAny(auth, ['read', 'approve_data', 'propose_data']);
    return this.one(Prisma.sql`SELECT report_data_change_list() AS r`);
  }
  async decideDataChange(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'approve_data');
    const b = parse(z.object({ decision: z.enum(['approve_execute','reject','rollback']),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    const cfg = await this.settings();
    const items = (await this.listDataChanges(auth) as { items: Record<string, unknown>[] }).items;
    const p = items.find((i) => i.id === id); if (!p) throw problems.notFound();
    if (b.decision === 'approve_execute' && p.created_at
      && Date.now() - Date.parse(String(p.created_at)) > cfg.data_change_expiry_hours * 3600_000)
      throw new ProblemException(409, 'precondition_failed', {
        detail: 'This data-change proposal expired; propose it again with a fresh diff.' });
    if (!dataChangeDecisionAllowed(String(p.status), b.decision))
      throw new ProblemException(409, 'invalid_transition', {
        detail: `A ${String(p.status)} data change cannot be decided with ${b.decision}.` });
    if (b.decision === 'reject') {
      try { return await this.one(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'rejected'::text, ${b.reason}::text) AS r`); }
      catch (e) { throw mapDbError(e) ?? e; }
    }
    const input = { register_key: String(p.register_key), record_id: String(p.record_id), field: String(p.field),
      before: p.before_value, after: p.after_value, reason: String(p.reason), bulk_count: Number(p.bulk_count ?? 1) };
    if (dataChangeNeedsMakerChecker(input, cfg, String(p.proposer_id), auth.user.id))
      throw new ProblemException(403, 'action_forbidden', { detail: 'Maker-checker: a different approver is required for sensitive or bulk changes.' });
    if (b.decision === 'rollback') {
      const back = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_data_change_propose(${JSON.stringify({
        register_key: input.register_key, record_id: input.record_id, field: input.field,
        before: input.after, after: input.before, reason: b.reason, bulk_count: input.bulk_count,
        sensitive: Boolean(p.sensitive), qc: { rollback_of: id }, rollback_of: id })}::jsonb) AS r`);
      // The original stays executed until the compensating proposal is
      // itself approved and executed; only then does the database door
      // mark it rolled_back.
      return { rollback_proposal: back, approval_kind: 'data_change' };
    }
    if (!cfg.data_change_enabled) throw new ProblemException(403, 'action_forbidden', {
      detail: 'Data-change execution is off in Settings > Reports > Custom (data_change_enabled). The proposal stays recorded.' });
    const record = await this.registers.get(auth, input.register_key, input.record_id);
    const data = (record.data ?? record) as Record<string, unknown>;
    if (JSON.stringify(data[input.field] ?? null) !== JSON.stringify(input.before ?? null))
      throw new ProblemException(409, 'precondition_failed', {
        detail: 'The record changed since the diff preview; execution stopped and a fresh diff is required.' });
    const version = typeof record.version === 'number' ? String(record.version) : undefined;
    if (String(p.status) === 'proposed') {
      try { await this.one(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'approved'::text, ${b.reason}::text) AS r`); }
      catch (e) { throw mapDbError(e) ?? e; }
    }
    const saved = await this.registers.update(auth, input.register_key, input.record_id, version, { data: { [input.field]: input.after } });
    let done: Record<string, unknown>;
    try { done = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'executed'::text, ${b.reason}::text) AS r`); }
    catch (e) { throw mapDbError(e) ?? e; }
    return { ...done, approval_kind: 'data_change', record: saved };
  }
}
