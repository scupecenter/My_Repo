import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AiService } from '../ai/ai.service';
import { AiAskService } from '../ai/ai-ask.service';
import type { AiSource } from '../ai/ai-features.service';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const askBody = z
  .object({
    question: z.string().trim().min(1).max(2000),
    report_view_id: z.string().uuid().optional(),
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
  drill_count?: number;
}

interface ViewRow {
  id: string;
  name: string;
  screen_key: string;
  filters: unknown;
  columns: unknown;
}

/**
 * AI features of the intelligence center (R1-11, A1..A5; migration 10142; stacked on #3799 AI Ask). The
 * existing AI system is consumed, no parallel AI is built: every call runs through AiService.runFeature
 * (mode, switches, right, provider lock, daily caps, ai_calls audit) and every output gets a full audit
 * row in report_ai_outputs.
 *
 * Grounding (system data only): a prompt is built from the dictionary metric values in the caller's own
 * scope (report_ai_metric_values, which returns an empty list while the PMO-09 dictionary is absent, and
 * the features say so plainly), the saved-view definition, or records read as the caller through the AI
 * record reader (row security, masked fields omitted). No external source is ever read.
 *
 * Human confirmation: a summary is a draft until a human confirms it; sending generated content onward
 * from a draft is refused (invalid_transition). Answers shown to the asker (ask, variance explainer) are
 * recorded as delivered — displayed, never sent onward. The kill switch stops every report AI endpoint.
 */
@Injectable()
export class ReportAiService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly ai: AiService,
    private readonly askSvc: AiAskService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT report_ai`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_ai`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_ai`;
      throw p;
    }
  }

  private async cfg(): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT report_ai_cfg() AS r`);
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
    const rows = await this.db.tx.$queryRaw<ViewRow[]>(Prisma.sql`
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
    return rows[0];
  }

  private async metricValues(keys: string[]): Promise<MetricValue[]> {
    const rows = await this.db.tx.$queryRaw<{ r: MetricValue[] }[]>(
      Prisma.sql`SELECT report_ai_metric_values(${keys}::text[]) AS r`,
    );
    return rows[0]?.r ?? [];
  }

  /** A1: natural-language query over the report, through the existing AI Ask (#3799). */
  async ask(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(askBody, raw);
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    let view: ViewRow | null = null;
    if (b.report_view_id) view = await this.readableView(b.report_view_id);
    const r = await this.askSvc.ask({ question: b.question, records: b.records as never });
    const scope: Json = { question: b.question.slice(0, 200) };
    if (view) scope.report_view_id = view.id;
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_nl_query'::text, ${view?.id ?? null}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${r.id ?? null}::uuid, ${r.text}::text, ${JSON.stringify(r.sources)}::jsonb, 'delivered'::text, 'system_data_only'::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: r.id, text: r.text, sources: r.sources as AiSource[] };
  }

  /** A2: executive summary of one report / pack, grounded on the dictionary values in the caller's scope. */
  async summary(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(summaryBody, raw);
    const c = await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const view = await this.readableView(b.report_view_id);
    const values = await this.metricValues(b.metric_keys ?? []);
    const grounding = values.length > 0 ? 'system_data_only' : 'report_definition_only';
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
    const r = await this.ai.runFeature('report_summary', lines.join('\n'));
    const text = r.text.slice(0, Number(c.summary_max_chars ?? 4000));
    const sources: AiSource[] = [{ entity: 'report', id: view.id, display: view.name }];
    for (const v of values) sources.push({ entity: 'metric', id: v.key, display: v.key });
    const scope: Json = { report_view_id: view.id, as_of: b.as_of ?? null, region_id: b.region_id ?? null, metric_keys: b.metric_keys ?? [] };
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_summary'::text, ${view.id}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${r.id ?? null}::uuid, ${text}::text, ${JSON.stringify(sources)}::jsonb, 'draft'::text, ${grounding}::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: r.id, text, sources, status: 'draft', grounding };
  }

  /** A4: variance explainer for one metric at the drill-down: what moved, and by how much. */
  async variance(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(varianceBody, raw);
    await this.assertNotKilled();
    await this.access.requireRegions('reports', 'view');
    const values = await this.metricValues([b.metric_key]);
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
    const r = await this.ai.runFeature('report_variance', lines.join('\n'));
    const sources: AiSource[] = [{ entity: 'metric', id: v.key, display: v.key }];
    const scope: Json = { metric_key: v.key, as_of: b.as_of ?? null, region_id: b.region_id ?? null };
    const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
      'report_variance'::text, ${null}::uuid, ${JSON.stringify(scope)}::jsonb,
      ${r.id ?? null}::uuid, ${r.text}::text, ${JSON.stringify(sources)}::jsonb, 'delivered'::text, 'system_data_only'::text) AS r`);
    return { output_id: (recorded as { id?: string }).id, ai_call_id: r.id, text: r.text, sources, value: v };
  }

  /**
   * A3: anomaly and early-warning scan. Each banded metric is read through the single engine; a value
   * outside its band records an anomaly row. One early-warning text is generated for all breaches of the
   * scan (a draft, never sent). The open high-severity rows are the alert engine's feed (R1-3 consumes
   * report_ai_anomalies). While the dictionary is absent the scan answers deferred.
   */
  async anomalyScan(auth: AuthContext): Promise<Json> {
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
        const r = await this.ai.runFeature('report_anomaly', lines.join('\n'));
        const sources: AiSource[] = found.map((f) => ({ entity: 'metric', id: String(f.metric_key), display: String(f.metric_key) }));
        const recorded = await this.door(Prisma.sql`SELECT report_ai_output_record(
          'report_anomaly'::text, ${null}::uuid, ${JSON.stringify({ metric_keys: found.map((f) => f.metric_key) })}::jsonb,
          ${r.id ?? null}::uuid, ${r.text}::text, ${JSON.stringify(sources)}::jsonb, 'draft'::text, 'system_data_only'::text) AS r`);
        for (const f of found) {
          await this.door(Prisma.sql`SELECT report_ai_anomaly_link_output(${String(f.id)}::uuid, ${(recorded as { id?: string }).id}::uuid) AS r`);
        }
        return { status: 'breach', checked: values.length, anomalies: found, warning_output_id: (recorded as { id?: string }).id };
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
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT report_ai_anomalies_json() AS r`);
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
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT report_ai_outputs_json() AS r`);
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
    const v = await this.db.tx.$queryRaw<{ e: number }[]>(Prisma.sql`SELECT settings_etag('reports.ai') AS e`);
    return { ...c, version: v[0]?.e ?? 0, can_edit: await this.access.isAdmin('admin.settings', 'edit') };
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const { reason, ...body } = parse(configBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT admin_set_report_ai_config(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`,
    );
    const v = await this.db.tx.$queryRaw<{ e: number }[]>(Prisma.sql`SELECT settings_etag('reports.ai') AS e`);
    return { ...(rows[0]?.r ?? {}), version: v[0]?.e ?? 0 };
  }
}
