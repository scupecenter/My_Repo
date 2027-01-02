import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { AiService } from '../ai/ai.service';
import type { AiSource } from '../ai/ai-features.service';
import { ReportCustomService } from './report-custom.service';
import { assertCited, customDefinitionSchema, diffDefinitions, type Citation, type CustomDefinition } from './report-custom.rules';
import { applyConversationTurn, defaultConversationDefinition } from './report-conversation.rules';
import { CONTRACT_FIELD_AI_DEFAULTS, diffClauses, dueObligationAlerts, ocrReview, photoQc, syncDecision, validateCoverage, validateSpatialPlan } from './contract-field-ai.rules';
import { REPORT_AI_EVIDENCE_SETTINGS, coverageResult, defectProposalErrors, evidenceGate, faceRecognitionAllowed, fieldSyncDecision, mapQueryPlanErrors, photoQcSignals } from './report-ai-evidence.rules';
import { BOARD_PACK_SECTIONS, BOARD_PACK_SETTINGS, assembleBoardPack } from './board-pack.rules';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const askBody = z
  .object({
    question: z.string().trim().min(1).max(2000),
    report_view_id: z.string().uuid().optional(),
    report_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/).optional(),
    definition: customDefinitionSchema.optional(),
    lang: z.enum(['ar', 'en']).default('ar'),
    records: z
      .array(z.object({ kind: z.string().min(1).max(40), id: z.string().max(64) }).strict())
      .min(1)
      .max(10000)
      .optional(),
  })
  .strict();
const summaryBody = z
  .object({
    report_view_id: z.string().uuid(),
    metric_keys: z.array(z.string().regex(/^[a-z0-9_]{1,120}$/)).max(50).optional(),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    region_id: z.number().int().min(1).max(99).optional(),
  })
  .strict();
const varianceBody = z
  .object({
    metric_key: z.string().regex(/^[a-z0-9_]{1,120}$/),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    region_id: z.number().int().min(1).max(99).optional(),
  })
  .strict();
const configBody = z
  .object({
    kill_switch: z.boolean(),
    require_confirmation: z.boolean(),
    summary_max_chars: z.number().int().min(500).max(20000),
    anomaly_bands: z.record(
      z.string(),
      z.object({ low: z.number(), high: z.number(), severity: z.enum(['info', 'warning', 'high']) }).strict(),
    ),
    reason,
  })
  .strict();

const conversationCreateBody = z.object({
  report_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/).optional(),
  definition: customDefinitionSchema.optional(),
  definition_id: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000).optional(),
  lang: z.enum(['ar', 'en']).default('ar'),
}).strict();
const conversationTurnBody = z.object({
  message: z.string().trim().min(1).max(2000),
  lang: z.enum(['ar', 'en']).default('ar'),
}).strict();
const conversationSaveBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  shared: z.boolean().default(false),
  note: z.string().max(500).optional(),
}).strict();

interface MetricValue {
  key: string;
  kind?: string;
  value?: number | null;
  numerator?: number | null;
  denominator?: number | null;
  coverage_ratio?: number | null;
  formula?: string;
  unit?: string;
  as_of?: string;
  timezone?: string;
  drill_count?: number;
  definition_version?: number | null;
}

interface ViewRow {
  id: string;
  name: string;
  screen_key: string;
  filters: unknown;
  columns: unknown;
}

/**
 * AI features of the intelligence center (R1-11, A1..A5; migrations 1670 and 11721; re-founded on Report Center 11720). The
 * existing AI system is consumed, no parallel AI is built: every call runs through AiService.runFeature
 * (mode, switches, right, provider lock, daily caps, ai_calls audit) and every output gets a full audit
 * row in report_ai_outputs.
 *
 * Grounding (system data only): a prompt is built from the dictionary metric values in the caller's own
 * scope (report_ai_metric_values, which returns an empty list while the PMO-09 dictionary is absent, and
 * the features say so plainly), the saved-view definition, or the 11720 custom preview read as the caller. No external source is ever read.
 *
 * Human confirmation: a summary is a draft until a human confirms it; sending generated content onward
 * from a draft is refused (invalid_transition). Answers shown to the asker (ask, variance explainer) are
 * recorded as delivered — displayed, never sent onward. The kill switch stops every report AI endpoint.
 */
@Injectable()
export class ReportAiService {
  constructor(
    private readonly db: DbDoorService,
    private readonly access: AccessService,
    private readonly ai: AiService,
    private readonly custom: ReportCustomService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    return (await this.db.callRSavepoint('report_ai', sql) as Json | null) ?? {};
  }

  private async cfg(): Promise<Json> {
    const rows = await this.db.queryRows<{ r: Json }[]>(Prisma.sql`SELECT report_ai_cfg() AS r`);
    return rows[0]?.r ?? {};
  }

  private async assertNotKilled(): Promise<Json> {
    const c = await this.cfg();
    if (c.kill_switch === true) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Report AI is switched off (kill switch).' });
    }
    return c;
  }

  /** The saved view, or a refusal when the caller cannot read it (owner, shared with them, or everyone). */
  private async readableView(viewId: string): Promise<ViewRow> {
    const rows = await this.db.queryRows<ViewRow[]>(Prisma.sql`
      SELECT v.id::text AS id, v.name, v.screen_key, v.filters, v.columns FROM public.saved_views v
       WHERE v.id = ${viewId}::uuid AND v.is_active
         AND (v.owner_id = public.app_actor() OR v.share_everyone
              OR EXISTS (SELECT 1 FROM public.saved_view_targets t WHERE t.view_id = v.id
                          AND ((t.target_kind = 'user' AND t.target_id = public.app_actor())
                               OR (t.target_kind = 'role' AND t.target_id IN
                                     (SELECT ura.role_id FROM public.user_role_assignments ura
                                       WHERE ura.user_id = public.app_actor() AND ura.valid_from <= now()
                                         AND (ura.valid_to IS NULL OR ura.valid_to > now()))))))`);
    if (rows.length === 0) throw new ProblemException(403, 'action_forbidden', { detail: 'You cannot read this report.' });
    return rows[0]!;
  }

  private async metricValues(keys: string[], regionId?: number, asOf?: string): Promise<MetricValue[]> {
    if (keys.length === 0) return [];
    // Bind the key list as JSON, not as a JS array parameter: the driver does not
    // bind a JS array to text[] here, which answered 500 for summary/variance.
    // The requested region/as-of narrow the dictionary read itself, not only the recorded scope.
    const rows = await this.db.queryRows<{ r: MetricValue[] }[]>(
      Prisma.sql`SELECT report_ai_metric_values(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb)), ${regionId ?? null}::int, ${asOf ?? null}::date) AS r`,
    );
    return (rows[0]?.r ?? []).filter((v) => v && typeof v === 'object');
  }

  private citedText(text: string, citations: Citation[], fallback: string, maxChars = 20000): string {
    const ok = assertCited(text, citations).ok ? text : fallback;
    if (ok.length <= maxChars) return ok;
    // Never truncate through a citation marker: fall back, or cut at the last whole citation.
    if (fallback.length <= maxChars) return fallback;
    const cut = ok.slice(0, maxChars);
    const last = cut.lastIndexOf(']');
    return last > 0 ? cut.slice(0, last + 1) : fallback.slice(0, maxChars);
  }
  private metricCitations(values: MetricValue[], source: string, scope: Json = {}): Citation[] {
    return values.filter((v) => typeof v.value === 'number').map((v, i) => ({
      id: `c${i + 1}`, value: v.value as number, unit: v.unit ?? '', metric: v.key,
      label_en: v.key, label_ar: v.key, source, filters: [], period: { as_of: v.as_of ?? null },
      scope, as_of: v.as_of ?? new Date().toISOString(), record_count: v.drill_count ?? 0,
      formula: v.formula ?? null, definition_version: v.definition_version ?? null, query_id: `metric_${v.key}`, timezone: v.timezone ?? 'Africa/Tripoli',
      drill: { report_key: source, group_key: null, column: v.key },
    }));
  }
  private async previewTurn(auth: AuthContext, definition: CustomDefinition, lang: 'ar' | 'en', clarifications: unknown[]) {
    if (clarifications.length) return null;
    const prev = await this.custom.preview(auth, { definition, lang });
    return { plan: prev.plan, narrative: prev.narrative, citations: prev.citations, qc: prev.qc,
      mobile: prev.mobile, chart: prev.chart, run: prev.run, export_appendix: prev.export_appendix };
  }

  /** A1: natural-language query over tables/reports through the 11720 engine. */
  async ask(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(askBody, raw);
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    let view: ViewRow | null = null;
    if (b.report_view_id) view = await this.readableView(b.report_view_id);
    const base = b.definition ?? defaultConversationDefinition(b.report_key ?? 'site_portfolio');
    const turn = applyConversationTurn(base, b.question);
    if (turn.clarifications.length || turn.data_change_intent) {
      return { text: turn.clarifications[0]?.[b.lang === 'ar' ? 'question_ar' : 'question_en'] ?? '',
        sources: [], definition: turn.definition, changes: turn.changes,
        clarifications: turn.clarifications, assumptions: turn.assumptions,
        data_change_intent: turn.data_change_intent, ask_presence: await this.custom.askPresence(auth, 'report') };
    }
    const preview = await this.previewTurn(auth, turn.definition, b.lang, []);
    const sources: AiSource[] = [{ entity: 'report', id: turn.definition.report_key, display: turn.definition.title_en }];
    if (view) sources.push({ entity: 'report', id: view.id, display: view.name });
    // Audit scope carries no question text (keep_text stays off) and no record ids:
    // a selection is counted, never expanded beyond the caller's scope.
    const scope: Json = { question_chars: b.question.length, report_key: turn.definition.report_key,
      selected_records: b.records?.length ?? 0,
      query_id: (preview?.plan as Json | undefined)?.query_id ?? null };
    if (view) scope.report_view_id = view.id;
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_nl_query'::text, ${view?.id ?? null}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${null}::uuid, ${preview?.narrative ?? ''}::text, ${JSON.stringify(sources)}::jsonb, 'delivered'::text, 'system_data_only'::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: null, text: preview?.narrative ?? '', sources,
      definition: turn.definition, changes: turn.changes, clarifications: [], assumptions: turn.assumptions,
      preview, ask_presence: await this.custom.askPresence(auth, 'report') };
  }

  async createConversation(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(conversationCreateBody, raw ?? {});
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const base = b.definition ?? defaultConversationDefinition(b.report_key ?? 'site_portfolio');
    const created = await this.door(Prisma.sql`SELECT report_conversation_create(
      ${JSON.stringify(base)}::jsonb, ${b.definition_id ?? null}::uuid) AS r`);
    if (!b.message) return { ...created, ask_presence: await this.custom.askPresence(auth, 'report_center') };
    return this.conversationTurn(auth, String(created.id), { message: b.message, lang: b.lang });
  }
  async listConversations(_auth: AuthContext): Promise<Json> {
    void _auth;
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_conversation_list() AS r`);
  }
  async getConversation(auth: AuthContext, id: string): Promise<Json> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    const out = await this.door(Prisma.sql`SELECT report_conversation_get(${id}::uuid) AS r`);
    return { ...out, ask_presence: await this.custom.askPresence(auth, 'report_center') };
  }
  async conversationTurn(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const b = parse(conversationTurnBody, raw);
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const current = await this.door(Prisma.sql`SELECT report_conversation_get(${id}::uuid) AS r`);
    const before = customDefinitionSchema.parse(current.definition);
    const turn = applyConversationTurn(before, b.message);
    const preview = turn.data_change_intent ? null : await this.previewTurn(auth, turn.definition, b.lang, turn.clarifications);
    const status = turn.clarifications.length ? 'clarifying' : 'ready';
    const saved = await this.door(Prisma.sql`SELECT report_conversation_turn(${id}::uuid, ${JSON.stringify({
      message: b.message, definition: turn.definition, changes: turn.changes,
      clarifications: turn.clarifications, assumptions: turn.assumptions, status,
      preview: preview ? { plan: preview.plan, narrative: preview.narrative, citations: preview.citations,
        qc: preview.qc, mobile: preview.mobile, chart: preview.chart } : null })}::jsonb) AS r`);
    return { ...saved, definition: turn.definition, definition_diff: diffDefinitions(before, turn.definition),
      changes: turn.changes, clarifications: turn.clarifications, assumptions: turn.assumptions,
      data_change_intent: turn.data_change_intent, preview,
      ask_presence: await this.custom.askPresence(auth, 'report_center') };
  }
  async saveConversation(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const b = parse(conversationSaveBody, raw ?? {});
    await this.assertNotKilled();
    const current = await this.door(Prisma.sql`SELECT report_conversation_get(${id}::uuid) AS r`);
    const definition = customDefinitionSchema.parse(current.definition);
    const saved = await this.custom.save(auth, {
      ...(current.definition_id ? { id: current.definition_id } : {}),
      name: b.name ?? definition.title_en, definition, shared: b.shared, note: b.note ?? 'Conversational report' });
    const updated = await this.door(Prisma.sql`SELECT report_conversation_turn(${id}::uuid, ${JSON.stringify({
      message: 'Save conversation definition', definition, changes: ['save'], clarifications: [],
      assumptions: [], status: 'saved', definition_id: (saved as Json).id, preview: null })}::jsonb) AS r`);
    return { conversation: updated, saved };
  }
  async removeConversation(auth: AuthContext, id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    await this.db.execute(Prisma.sql`SELECT report_conversation_remove(${id}::uuid)`);
  }

  /** A2: executive summary of one report / pack, grounded on the dictionary values in the caller's scope. */
  async summary(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(summaryBody, raw);
    const c = await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const view = await this.readableView(b.report_view_id);
    const values = await this.metricValues(b.metric_keys ?? [], b.region_id, b.as_of);
    const grounding = values.some((v) => typeof v.value === 'number')
      ? 'system_data_only' : 'report_definition_only';
    const lines = [
      'You write an executive summary for a project management report. Use only the figures below; when they do not hold an answer, say so plainly. Do not invent facts. Keep it short: headline, what changed, what needs a decision.',
      `Report: ${view.name} (saved view ${view.screen_key}).`,
      `Definition: ${JSON.stringify({ filters: view.filters, columns: view.columns }).slice(0, 4000)}`,
    ];
    for (const v of values) {
      lines.push(`Metric ${v.key}: value ${v.value ?? 'unknown'} ${v.unit ?? ''} (as of ${v.as_of ?? b.as_of ?? 'today'}; numerator ${v.numerator ?? 'unknown'}, denominator ${v.denominator ?? 'unknown'}, coverage ${v.coverage_ratio ?? 'unknown'}).`);
    }
    if (values.length === 0) {
      lines.push('No metric values are available for this report yet (the PMO metrics dictionary is not present, or no metric keys were given); summarise the report definition only, and say plainly that no figures were available.');
    }
    const citations = this.metricCitations(values, 'pmo_metrics', { region_id: b.region_id ?? null, as_of: b.as_of ?? null });
    lines.push('Every number must be followed immediately by its citation marker, for example [c1]. A number without a marker will be blocked.');
    citations.forEach((c) => lines.push(`Citation [${c.id}] is metric ${c.metric}.`));
    const r = await this.ai.runFeature('report_summary', lines.join('\n'));
    const fallback = citations.length
      ? citations.map((x) => `${x.metric}: ${x.value} [${x.id}]`).join('; ')
      : 'No metric figures were available for this report.';
    const text = this.citedText(r.text, citations, fallback, Number(c.summary_max_chars ?? 4000));
    const sources: AiSource[] = [{ entity: 'report', id: view.id, display: view.name }];
    for (const v of values) sources.push({ entity: 'metric', id: v.key, display: v.key });
    const scope: Json = { report_view_id: view.id, as_of: b.as_of ?? null, region_id: b.region_id ?? null, metric_keys: b.metric_keys ?? [] };
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_summary'::text, ${view.id}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${r.id ?? null}::uuid, ${text}::text, ${JSON.stringify(sources)}::jsonb, 'draft'::text, ${grounding}::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: r.id, text, sources, citations, status: 'draft', grounding };
  }

  /** A4: variance explainer for one metric at the drill-down: what moved, and by how much. */
  async variance(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(varianceBody, raw);
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const values = await this.metricValues([b.metric_key], b.region_id, b.as_of);
    const v = values[0];
    if (!v) {
      throw problems.notFound('The metric is not available yet (the PMO metrics dictionary is not present, or the metric has no computation yet).');
    }
    const priorList = (await this.anomalies()) as { items: { metric_key: string; observed_value: number | null }[] };
    const prior = priorList.items.find((x) => x.metric_key === b.metric_key);
    const lines = [
      'You explain a variance in a project management metric. Use only the figures below; do not invent facts. Say what moved, by how much, and what it means — in two short paragraphs at most.',
      `Metric ${v.key} (${v.kind ?? ''}): value ${v.value ?? 'unknown'} ${v.unit ?? ''} as of ${v.as_of ?? b.as_of ?? 'today'}; numerator ${v.numerator ?? 'unknown'}, denominator ${v.denominator ?? 'unknown'}, coverage ${v.coverage_ratio ?? 'unknown'}; formula: ${v.formula ?? 'not stated'}.`,
    ];
    if (prior && prior.observed_value !== null && v.value !== null && v.value !== undefined) {
      lines.push(`Previously observed value for this metric: ${prior.observed_value}.`);
    }
    const citations = this.metricCitations([v], 'pmo_metrics', { region_id: b.region_id ?? null, as_of: b.as_of ?? null });
    lines.push('Every number must be followed immediately by [c1]. A number without that marker will be blocked.');
    const r = await this.ai.runFeature('report_variance', lines.join('\n'));
    const text = this.citedText(r.text, citations, citations.length ? `${v.key}: ${citations[0]!.value} [c1]` : 'No cited figure was available.');
    const sources: AiSource[] = [{ entity: 'metric', id: v.key, display: v.key }];
    const scope: Json = { metric_key: v.key, as_of: b.as_of ?? null, region_id: b.region_id ?? null };
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_variance'::text, ${null}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${r.id ?? null}::uuid, ${text}::text, ${JSON.stringify(sources)}::jsonb, 'delivered'::text, 'system_data_only'::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: r.id, text, sources, citations, value: v };
  }

  /**
   * A3: anomaly and early-warning scan. Each banded metric is read through the single engine; a value
   * outside its band records an anomaly row. One early-warning text is generated for all breaches of the
   * scan (a draft, never sent). The open high-severity rows are the alert engine's feed (R1-3 consumes
   * report_ai_anomalies). While the dictionary is absent the scan answers deferred.
   */
  async anomalyScan(_auth: AuthContext): Promise<Json> {
    void _auth;
    const c = await this.assertNotKilled();
    await this.access.requireAdmin('admin.settings', 'edit');
    const bands = (c.anomaly_bands ?? {}) as Record<string, { low: number; high: number; severity: string }>;
    const keys = Object.keys(bands);
    if (keys.length === 0) return { status: 'no_bands', checked: 0, anomalies: [] };
    const values = await this.metricValues(keys);
    if (values.length === 0) {
      return { status: 'deferred', checked: 0, anomalies: [], detail: 'The PMO metrics dictionary is not present yet.' };
    }
    const found: Json[] = [];
    for (const v of values) {
      const band = bands[v.key];
      if (!band || v.value === null || v.value === undefined) continue;
      if (v.value < band.low || v.value > band.high) {
        const rec = await this.door(Prisma.sql`SELECT report_ai_anomaly_record(
          ${v.key}::text, ${v.as_of ?? null}::date, ${v.value}::numeric, ${band.low}::numeric, ${band.high}::numeric,
          ${band.severity}::text, ${null}::uuid) AS r`);
        found.push({ ...(rec as Json), observed_value: v.value, expected_low: band.low, expected_high: band.high });
      }
    }
    if (found.length > 0) {
      try {
        const lines = [
          'You write an early warning for project management metrics that left their expected band. Use only the figures below; do not invent facts. One short paragraph per metric: what breached, by how much, and the first action.',
        ];
        for (const f of found) {
          lines.push(`Metric ${String(f.metric_key)}: observed ${String(f.observed_value)}, expected band ${String(f.expected_low)}..${String(f.expected_high)}, severity ${String(f.severity)}.`);
        }
        const citations: Citation[] = found.map((f, i) => ({ id: `c${i + 1}`, value: Number(f.observed_value),
          unit: '', metric: String(f.metric_key), label_en: String(f.metric_key), label_ar: String(f.metric_key),
          source: 'pmo_metrics', filters: [], period: {}, scope: { metric_keys: found.map((f) => f.metric_key) }, as_of: new Date().toISOString(),
          record_count: 0, formula: `expected ${String(f.expected_low)}..${String(f.expected_high)}`,
          definition_version: null, query_id: `anomaly_${String(f.metric_key)}`, timezone: 'Africa/Tripoli',
          drill: { report_key: 'pmo_metrics', group_key: null, column: String(f.metric_key) } }));
        lines.push('Every observed number must be followed immediately by its citation marker, for example [c1].');
        const r = await this.ai.runFeature('report_anomaly', lines.join('\n'));
        const text = this.citedText(r.text, citations, citations.map((x) => `${x.metric}: ${x.value} [${x.id}]`).join('; '));
        const sources: AiSource[] = found.map((f) => ({ entity: 'metric', id: String(f.metric_key), display: String(f.metric_key) }));
        const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
          'report_anomaly'::text, ${null}::uuid, ${JSON.stringify({ metric_keys: found.map((f) => f.metric_key) })}::jsonb,
          ${r.id ?? null}::uuid, ${text}::text, ${JSON.stringify(sources)}::jsonb, 'draft'::text, 'system_data_only'::text) AS r`);
        for (const f of found) {
          await this.door(Prisma.sql`SELECT report_ai_anomaly_link_output(${String(f.id)}::uuid, ${(recorded as { id?: string }).id}::uuid) AS r`);
        }
        return { status: 'breach', checked: values.length, anomalies: found, warning_output_id: (recorded as { id?: string }).id, citations };
      } catch {
        // the anomalies are the feed; the warning text is a draft that may fail (feature off, model down)
        return { status: 'breach', checked: values.length, anomalies: found, warning: 'Early-warning text unavailable.' };
      }
    }
    return { status: 'ok', checked: values.length, anomalies: [] };
  }

  /** The open anomalies, highest severity first (the alert engine's feed). */
  async anomalies(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.queryRows<{ r: Json[] }[]>(Prisma.sql`SELECT report_ai_anomalies_json() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async acknowledgeAnomaly(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_ai_anomaly_acknowledge(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async dismissAnomaly(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_ai_anomaly_dismiss(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** The caller's AI outputs (a System Admin sees all), latest first. */
  async outputs(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.queryRows<{ r: Json[] }[]>(Prisma.sql`SELECT report_ai_outputs_json() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async output(id: string): Promise<Json> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const list = (await this.outputs()) as { items: Json[] };
    const row = list.items.find((x) => x.id === id);
    if (!row) throw problems.notFound();
    return row;
  }

  /** A human confirms a draft output for sending. */
  async confirm(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_ai_output_confirm(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** Sends a confirmed output onward. A draft is refused: a human must confirm it first. */
  async send(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_ai_output_send(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async discard(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_ai_output_discard(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** A5: the report-AI settings, with the kill switch and the confirmation rule. */
  async settings(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const c = await this.cfg();
    const v = await this.db.queryRows<{ e: number }[]>(Prisma.sql`SELECT settings_etag('reports.ai') AS e`);
    return { ...c, version: v[0]?.e ?? 0, can_edit: await this.access.isAdmin('admin.settings', 'edit'),
      contract_field_ai: CONTRACT_FIELD_AI_DEFAULTS, report_ai_evidence: REPORT_AI_EVIDENCE_SETTINGS,
      face_recognition_allowed: faceRecognitionAllowed() };
  }

  /**
   * Contract/field AI + report evidence assess (AI-06/AI-08, compute-only, off by default in
   * the settings above): clause diff, approved-obligation alerts, OCR uncertainty, photo QC
   * review signals, spatial/coverage provenance, offline sync decisions and the citation
   * evidence gate over caller-supplied objects. Face recognition is never allowed; nothing
   * is stored, sent or silently rejected here.
   */
  async fieldEvidenceAssess(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const clause = z.object({ key: z.string().min(1).max(120), title: z.string().max(500),
      value: z.string().max(8000), page: z.number().int().min(0) }).strict();
    const b = parse(z.object({
      clauses_before: z.array(clause).max(1000).optional(), clauses_after: z.array(clause).max(1000).optional(),
      obligations: z.array(z.object({ key: z.string().min(1).max(120),
        kind: z.enum(['expiry', 'renewal', 'guarantee', 'payment']), due: z.string().max(40),
        extraction_approved_by: z.string().min(1).max(120).optional(),
        citation_page: z.number().int().min(0) }).strict()).max(1000).optional(),
      obligation_within_days: z.number().int().min(0).max(3650).optional(),
      ocr_spans: z.array(z.object({ text: z.string().max(4000), confidence: z.number().min(0).max(1),
        page: z.number().int().min(0) }).strict()).max(2000).optional(),
      photo: z.object({ hash: z.string().min(1).max(200),
        gps: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).strict().optional(),
        taken_at: z.string().max(40).optional(), width: z.number().int().min(0), height: z.number().int().min(0),
        exif_keys: z.array(z.string().min(1).max(80)).max(100) }).strict().optional(),
      known_hashes: z.array(z.string().min(1).max(200)).max(1000).optional(),
      visit: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
        from: z.string().max(40), to: z.string().max(40) }).strict().optional(),
      field_photo: z.object({ id: z.string().min(1).max(120), content_hash: z.string().min(1).max(200),
        lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(),
        taken_at: z.string().max(40).nullable(), quality_score: z.number().min(0).max(1).nullable() }).strict().optional(),
      defect_proposal: z.object({ label: z.string().max(500), confidence: z.number(),
        position: z.object({ x: z.number(), y: z.number() }).strict().nullable() }).strict().optional(),
      spatial_plan: z.object({ layers: z.array(z.string().min(1).max(120)).max(100),
        filters: z.array(z.string().max(500)).max(100), aggregation: z.enum(['count', 'sum', 'none']),
        executor: z.literal('gis_engine'), citation_required: z.literal(true) }).strict().optional(),
      map_plan: z.object({ layers: z.array(z.string().min(1).max(120)).max(100),
        filters: z.record(z.string(), z.unknown()), citation_source: z.string().max(500),
        as_of: z.string().max(40) }).strict().optional(),
      coverage: z.object({ percent: z.number(), source: z.string().max(500), as_of: z.string().max(40),
        assumptions: z.array(z.string().min(1).max(500)).max(100), uncertainty_percent: z.number(),
        computed_by: z.enum(['gis_engine', 'model']) }).strict().optional(),
      coverage_cells: z.object({ cells: z.array(z.object({ id: z.string().min(1).max(120),
          covered: z.boolean() }).strict()).max(10000), source: z.string().max(500),
        as_of: z.string().max(40), assumptions: z.array(z.string().min(1).max(500)).max(100),
        uncertainty_pct: z.number().nullable().optional() }).strict().optional(),
      offline_capture: z.object({ local_id: z.string().min(1).max(120), captured_at: z.string().max(40),
        tags: z.array(z.string().min(1).max(80)).max(100), server_version: z.number().int().min(0).optional(),
        local_version: z.number().int().min(0) }).strict().optional(),
      field_sync: z.object({ local_version: z.number().int().min(0), server_version: z.number().int().min(0),
        local_changed: z.boolean(), server_changed: z.boolean() }).strict().optional(),
      evidence_numbers: z.array(z.object({ label: z.string().min(1).max(200), value: z.number().finite(),
        citation: z.object({ source_key: z.string().max(200), as_of: z.string().max(40),
          record_ids: z.array(z.string().min(1).max(120)).max(1000) }).strict().nullable() }).strict()).max(1000).optional(),
      now: z.string().max(40).optional(),
    }).strict(), raw);
    const now = b.now ?? new Date().toISOString();
    return {
      contract_field_ai: CONTRACT_FIELD_AI_DEFAULTS,
      report_ai_evidence: REPORT_AI_EVIDENCE_SETTINGS,
      face_recognition_allowed: faceRecognitionAllowed(),
      ...(b.clauses_before && b.clauses_after ? { clause_diff: diffClauses(b.clauses_before, b.clauses_after) } : {}),
      ...(b.obligations ? { obligation_alerts: dueObligationAlerts(b.obligations, now, b.obligation_within_days ?? 30) } : {}),
      ...(b.ocr_spans ? { ocr_review: ocrReview(b.ocr_spans) } : {}),
      ...(b.photo && b.visit ? { photo_qc: photoQc(b.photo, b.known_hashes ?? [], b.visit) } : {}),
      ...(b.field_photo && b.visit ? { photo_qc_signals: photoQcSignals(b.field_photo,
        { lat: b.visit.lat, lng: b.visit.lon, starts_at: b.visit.from, ends_at: b.visit.to,
          known_hashes: b.known_hashes ?? [] }) } : {}),
      ...(b.defect_proposal ? { defect_proposal_errors: defectProposalErrors(b.defect_proposal) } : {}),
      ...(b.spatial_plan ? { spatial_plan_errors: validateSpatialPlan(b.spatial_plan) } : {}),
      ...(b.map_plan ? { map_plan_errors: mapQueryPlanErrors(b.map_plan) } : {}),
      ...(b.coverage ? { coverage_errors: validateCoverage(b.coverage) } : {}),
      ...(b.coverage_cells ? { coverage_result: coverageResult(b.coverage_cells, now) } : {}),
      ...(b.offline_capture ? { sync_decision: syncDecision(b.offline_capture) } : {}),
      ...(b.field_sync ? { field_sync_decision: fieldSyncDecision(b.field_sync) } : {}),
      ...(b.evidence_numbers ? { evidence_gate: evidenceGate(b.evidence_numbers, now) } : {}),
    } as unknown as Json;
  }

  /**
   * Board-pack assembly assess (compute-only): one assembled pack over the Report
   * Center catalogue, never a second report engine. Sections naming a report the
   * caller may not view, and required narrative slots left empty, are reported
   * missing by name, never silently dropped. Settings are off by default;
   * nothing is stored, sent or published here.
   */
  async boardPackAssess(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const b = parse(z.object({
      readable_report_keys: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,59}$/)).max(200).default([]),
      narratives: z.record(z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
        z.string().max(20000).nullable()).default({}),
    }).strict(), raw);
    return {
      settings: BOARD_PACK_SETTINGS,
      sections: BOARD_PACK_SECTIONS,
      assembly: assembleBoardPack({
        readableReportKeys: b.readable_report_keys,
        narratives: b.narratives,
      }),
      writes: false,
    } as unknown as Json;
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const { reason, ...body } = parse(configBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    const rows = await this.db.queryRows<{ r: Json }[]>(
      Prisma.sql`SELECT admin_set_report_ai_config(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`,
    );
    const v = await this.db.queryRows<{ e: number }[]>(Prisma.sql`SELECT settings_etag('reports.ai') AS e`);
    return { ...(rows[0]?.r ?? {}), version: v[0]?.e ?? 0 };
  }
}
