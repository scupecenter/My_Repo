import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService, type DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { RegistersService } from '../registers/registers.service';
import { ReportsService } from './reports.service';
import {
  CUSTOM_DEFAULTS, REPORT_PERMISSION_ACTIONS, applyDefinition, askVisibility, assertCited,
  citationsForRun, customDefinitionSchema, dataChangeNeedsMakerChecker, dataChangeProblem,
  diffDefinitions, exportAppendix, mobileMini, narrativeFromRun, qcRun, queryPlan,
  type CustomDefinition, type CustomSettings, type ReportPermission,
} from './report-custom.rules';
const settingsBody = z.object({
  custom_enabled: z.boolean(), ask_visible: z.boolean(), ask_contextual: z.boolean(),
  max_versions: z.number().int().min(1).max(500), max_definitions_per_owner: z.number().int().min(1).max(1000),
  max_rows: z.number().int().min(10).max(5000), require_maker_checker: z.boolean(),
  bulk_threshold: z.number().int().min(1).max(10000), data_change_enabled: z.boolean(),
  share_enabled: z.boolean(), schedule_enabled: z.boolean(), export_appendix: z.boolean(),
  snapshot_retention_days: z.number().int().min(1).max(3650),
  mobile_mini_rows: z.number().int().min(1).max(100), mobile_mini_columns: z.number().int().min(1).max(12),
  citation_required: z.literal(true), qc_block_publish: z.boolean(),
  sensitive_fields: z.array(z.string().max(80)).max(100),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const saveBody = z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(120),
  definition: customDefinitionSchema, shared: z.boolean().default(false), note: z.string().max(500).optional() }).strict();
const previewBody = z.object({ definition: customDefinitionSchema,
  version: z.number().int().min(1).optional(), lang: z.enum(['ar','en']).default('ar') }).strict();
const scheduleBody = z.object({ cron: z.string().trim().min(1).max(120),
  timezone: z.string().trim().min(1).max(60).default('Africa/Tripoli'),
  format: z.enum(['pdf','xlsx','csv']).default('pdf'), enabled: z.boolean().default(true),
  recipients: z.array(z.string().uuid()).max(50).default([]) }).strict();
const proposeBody = z.object({ register_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  record_id: z.string().uuid(), field: z.string().trim().min(1).max(80), after: z.unknown(),
  reason: z.string().trim().min(3).max(1000), bulk_count: z.number().int().min(1).max(10000).default(1) }).strict();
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
  constructor(private readonly db: DbService, private readonly access: AccessService,
    private readonly reports: ReportsService, private readonly registers: RegistersService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql); return rows[0]!.r;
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
  async grants(auth: AuthContext): Promise<string[]> {
    const out: string[] = [];
    for (const action of Object.values(REPORT_PERMISSION_ACTIONS))
      if (await this.access.hasGrant(auth, 'reports', action as DbAction)) out.push(action);
    return out;
  }
  async askPresence(auth: AuthContext, surface = 'report_center') {
    const cfg = await this.settings(); const grants = await this.grants(auth);
    const regions = await this.access.regions('reports', 'view');
    return { ...askVisibility({ cfg, grants, regions, surface }), surface, permissions: grants };
  }
  async preview(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'read');
    const b = parse(previewBody, raw); const cfg = await this.settings();
    if (!cfg.custom_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Customized reports are off in Settings > Reports.' });
    const def: CustomDefinition = { ...b.definition, limit: Math.min(b.definition.limit, cfg.max_rows) };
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
    const executedPlan = { ...plan, executed: true, estimated_rows: run.totals.count };
    const citations = citationsForRun(run, def, executedPlan);
    const narrative = narrativeFromRun(run, citations, b.lang);
    const cited = assertCited(narrative, citations);
    if (!cited.ok) throw new ProblemException(422, 'validation_failed', {
      detail: `Narrative blocked: uncited number(s) ${cited.uncited.join(', ')}.` });
    return { definition: def, plan: executedPlan, run, chart: run.chart, narrative, citations,
      qc: qcRun(run, cfg), mobile: mobileMini(run, cfg),
      export_appendix: cfg.export_appendix ? exportAppendix(run, citations, executedPlan) : null,
      kind_label: def.kind, approval_kind: null };
  }
  async list(auth: AuthContext) { await this.require(auth, 'read');
    return this.one(Prisma.sql`SELECT report_custom_list() AS r`); }
  async save(auth: AuthContext, raw: unknown) {
    const b = parse(saveBody, raw); await this.require(auth, b.id ? 'edit_definition' : 'draft');
    const cfg = await this.settings();
    if (b.shared && !cfg.share_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Sharing is off in Settings > Reports.' });
    return this.one(Prisma.sql`SELECT report_custom_save(${JSON.stringify({
      ...(b.id ? { id: b.id } : {}), name: b.name, kind: b.definition.kind,
      definition: b.definition, shared: b.shared, note: b.note ?? null })}::jsonb) AS r`);
  }
  async publish(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'publish');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    const cfg = await this.settings();
    if (cfg.qc_block_publish) {
      const items = (await this.list(auth) as { items: { id: string; definition: CustomDefinition }[] }).items;
      const found = items.find((i) => i.id === id); if (!found) throw problems.notFound();
      const prev = await this.preview(auth, { definition: found.definition, lang: 'en' });
      if (!prev.qc.ok) throw new ProblemException(422, 'validation_failed', {
        detail: `Publish blocked by QC: ${prev.qc.issues.filter((i) => i.severity === 'block').map((i) => i.detail).join(' ')}` });
    }
    const out = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_custom_publish(${id}::uuid, ${b.reason}::text) AS r`);
    return { ...out, approval_kind: 'report_publish' };
  }
  async versions(auth: AuthContext, id: string) { await this.require(auth, 'read');
    return this.one(Prisma.sql`SELECT report_custom_versions_json(${id}::uuid) AS r`); }
  async diff(auth: AuthContext, id: string, from: number, to: number) {
    const v = await this.versions(auth, id) as { items: { version: number; definition: CustomDefinition }[] };
    const a = v.items.find((x) => x.version === from); const b = v.items.find((x) => x.version === to);
    if (!a || !b) throw problems.notFound();
    return { from, to, definition_diff: diffDefinitions(a.definition, b.definition) };
  }
  async rollback(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'edit_definition');
    const b = parse(z.object({ version: z.number().int().min(1) }).strict(), raw ?? {});
    return this.one(Prisma.sql`SELECT report_custom_rollback(${id}::uuid, ${b.version}::int) AS r`);
  }
  async schedule(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'edit_definition'); const cfg = await this.settings();
    if (!cfg.schedule_enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Scheduling is off in Settings > Reports.' });
    const b = parse(scheduleBody, raw ?? {});
    const next = b.enabled ? new Date(Date.now() + 3600_000).toISOString() : null;
    return this.one(Prisma.sql`SELECT report_custom_schedule(${id}::uuid,
      ${JSON.stringify({ ...b, export_appendix: cfg.export_appendix })}::jsonb, ${next}::timestamptz) AS r`);
  }
  async snapshot(auth: AuthContext, id: string) {
    await this.require(auth, 'draft');
    const items = (await this.list(auth) as { items: { id: string; definition: CustomDefinition }[] }).items;
    const found = items.find((i) => i.id === id); if (!found) throw problems.notFound();
    const prev = await this.preview(auth, { definition: { ...found.definition, kind: 'snapshot' }, lang: 'en' });
    return this.one(Prisma.sql`SELECT report_custom_snapshot(${id}::uuid,
      ${JSON.stringify(prev.run)}::jsonb, ${JSON.stringify(prev.citations)}::jsonb) AS r`);
  }
  async exportReport(auth: AuthContext, raw: unknown) {
    const b = parse(previewBody.extend({ format: z.enum(['csv','json']).default('csv') }).strict(), raw);
    const prev = await this.preview(auth, b);
    if (b.format === 'json') return { format: 'json', run: prev.run, citations: prev.citations, plan: prev.plan };
    const head = prev.run.columns.map((c) => c.code).join(',');
    const lines = prev.run.rows.map((r) => prev.run.columns.map((c) => `"${String(r[c.code] ?? '').replace(/"/g, '""')}"`).join(','));
    return { format: 'csv', content: [head, ...lines, '', prev.export_appendix ?? ''].join('\n') };
  }
  async remove(auth: AuthContext, id: string): Promise<void> {
    await this.require(auth, 'edit_definition');
    await this.db.tx.$executeRaw(Prisma.sql`SELECT report_custom_remove(${id}::uuid)`);
  }
  async proposeDataChange(auth: AuthContext, raw: unknown) {
    await this.require(auth, 'propose_data'); const b = parse(proposeBody, raw); const cfg = await this.settings();
    const record = await this.registers.get(auth, b.register_key, b.record_id);
    const data = (record.data ?? record) as Record<string, unknown>; const before = data[b.field] ?? null;
    const input = { register_key: b.register_key, record_id: b.record_id, field: b.field, before, after: b.after, reason: b.reason, bulk_count: b.bulk_count };
    const problem = dataChangeProblem(input, cfg);
    if (problem) throw new ProblemException(422, 'validation_failed', { detail: problem });
    return this.one(Prisma.sql`SELECT report_data_change_propose(${JSON.stringify({ ...input,
      sensitive: cfg.sensitive_fields.includes(b.field),
      qc: { ok: true, checks: ['before_value_read_under_caller_grants','no_delete','reason_present'] } })}::jsonb) AS r`);
  }
  async listDataChanges(auth: AuthContext) { await this.require(auth, 'read');
    return this.one(Prisma.sql`SELECT report_data_change_list() AS r`); }
  async decideDataChange(auth: AuthContext, id: string, raw: unknown) {
    await this.require(auth, 'approve_data');
    const b = parse(z.object({ decision: z.enum(['approve_execute','reject','rollback']),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    const cfg = await this.settings();
    const items = (await this.listDataChanges(auth) as { items: Record<string, unknown>[] }).items;
    const p = items.find((i) => i.id === id); if (!p) throw problems.notFound();
    if (b.decision === 'reject')
      return this.one(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'rejected'::text, ${b.reason}::text) AS r`);
    if (!cfg.data_change_enabled) throw new ProblemException(403, 'action_forbidden', {
      detail: 'Data-change execution is off in Settings > Reports > Custom (data_change_enabled). The proposal stays recorded.' });
    const input = { register_key: String(p.register_key), record_id: String(p.record_id), field: String(p.field),
      before: p.before_value, after: p.after_value, reason: String(p.reason), bulk_count: Number(p.bulk_count ?? 1) };
    if (dataChangeNeedsMakerChecker(input, cfg, String(p.proposer_id), auth.user.id))
      throw new ProblemException(403, 'action_forbidden', { detail: 'Maker-checker: a different approver is required for sensitive or bulk changes.' });
    if (b.decision === 'rollback') {
      const back = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_data_change_propose(${JSON.stringify({
        register_key: input.register_key, record_id: input.record_id, field: input.field,
        before: input.after, after: input.before, reason: b.reason, bulk_count: input.bulk_count,
        sensitive: Boolean(p.sensitive), qc: { rollback_of: id }, rollback_of: id })}::jsonb) AS r`);
      await this.one(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'rolled_back'::text, ${b.reason}::text) AS r`);
      return { rollback_proposal: back, approval_kind: 'data_change' };
    }
    const record = await this.registers.get(auth, input.register_key, input.record_id);
    const data = (record.data ?? record) as Record<string, unknown>;
    if (JSON.stringify(data[input.field] ?? null) !== JSON.stringify(input.before ?? null))
      throw new ProblemException(409, 'precondition_failed', {
        detail: 'The record changed since the diff preview; execution stopped and a fresh diff is required.' });
    const version = typeof record.version === 'number' ? String(record.version) : undefined;
    await this.one(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'approved'::text, ${b.reason}::text) AS r`);
    const saved = await this.registers.update(auth, input.register_key, input.record_id, version, { data: { [input.field]: input.after } });
    const done = await this.one<Record<string, unknown>>(Prisma.sql`SELECT report_data_change_decide(${id}::uuid, 'executed'::text, ${b.reason}::text) AS r`);
    return { ...done, approval_kind: 'data_change', record: saved };
  }
}
