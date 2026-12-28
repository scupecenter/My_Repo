import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(1000);
type Json = Record<string, unknown>;

/**
 * PMO/settings tail (batch 1D path C, migrations 12870-12874): the production
 * callers for demand drain, payment milestones, launch scenarios, activation
 * packs, settings health, WBS templates, content library, vendor SLA, EVM and
 * register fold. Rules live in the SQL doors; this service validates shape and
 * checks the caller's grant.
 */
@Injectable()
export class PmoTailService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one(sql: Prisma.Sql): Promise<Json> {
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(sql);
    return (r[0]?.j ?? {}) as Json;
  }
  private async rows(sql: Prisma.Sql): Promise<Json[]> {
    return this.db.tx.$queryRaw<Json[]>(sql);
  }
  private async admin(auth: AuthContext) { await this.access.requireModuleView(auth, 'admin.settings'); }

  // PMO-15 demand -> project
  async demandDrain(auth: AuthContext) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    return this.one(Prisma.sql`SELECT pmo_demand_project_drain() AS j`);
  }
  async demandCreateNow(auth: AuthContext, rawId: string) {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const r = await this.db.tx.$queryRaw<{ pid: string | null }[]>(
      Prisma.sql`SELECT pmo_demand_create_project(${id}::uuid, ${auth.user.id}::uuid, true) AS pid`);
    return { demand_id: id, project_id: r[0]?.pid ?? null, queued: !r[0]?.pid };
  }
  async demandAccept(auth: AuthContext, rawId: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const b = parse(z.object({ funding_amount: z.number().min(0), reason, version: z.number().int().min(1) }).strict(), raw);
    return this.one(Prisma.sql`SELECT pmo_demand_accept(${id}::uuid, ${b.funding_amount}::numeric, ${b.reason}::text, ${b.version}::int) AS j`);
  }
  async demandDedupe(auth: AuthContext, q: Record<string, unknown>) {
    void auth;
    const b = parse(z.object({ site_id: uuidSchema, title: z.string().trim().min(1).max(200) }).strict(),
      { site_id: q.site_id, title: q.title });
    return this.one(Prisma.sql`SELECT pmo_demand_dedupe_check(${b.site_id}::uuid, ${b.title}::text, ${auth.user.id}::uuid) AS j`);
  }
  async demandCapacity(q: Record<string, unknown>) {
    const b = parse(z.object({ site_id: uuidSchema, amount: z.coerce.number().min(0).optional() }).strict(),
      { site_id: q.site_id, amount: q.amount });
    return this.one(Prisma.sql`SELECT pmo_demand_intake_capacity(${b.site_id}::uuid, ${b.amount ?? null}::numeric) AS j`);
  }
  async demandFundingQuorum(rawId: string) {
    const id = parse(uuidSchema, rawId);
    return this.one(Prisma.sql`SELECT pmo_demand_funding_quorum(${id}::uuid) AS j`);
  }
  async demandQueue(auth: AuthContext) {
    await this.admin(auth);
    const items = await this.rows(Prisma.sql`
      SELECT q.demand_id, q.status, q.attempts, q.queued_at, p.project_id
        FROM pmo_demand_project_queue q
        LEFT JOIN pmo_demand_projects p ON p.demand_id = q.demand_id
       ORDER BY q.queued_at DESC LIMIT 200`);
    return { items };
  }

  // PMO-21 payment milestones
  async milestones() {
    const items = await this.rows(Prisma.sql`
      SELECT n.id AS node_id, n.name_en, n.name_ar, n.payment_status, n.payment_amount,
             n.payment_currency, n.site_id, s.project_id,
             payment_milestone_validate(n.id) AS validation,
             l.ledger_ref
        FROM pmo_wbs_nodes n JOIN sites s ON s.id = n.site_id
        LEFT JOIN pmo_milestone_ledger_links l ON l.node_id = n.id
       WHERE n.payment_milestone AND n.removed_at IS NULL
       ORDER BY n.payment_status, n.created_at LIMIT 500`);
    return { items };
  }
  async milestoneTransition(rawId: string, action: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(z.object({ reason }).strict(), raw);
    const act = parse(z.enum(['approve', 'pay', 'close']), action);
    const r = await this.one(Prisma.sql`SELECT payment_milestone_transition(${id}::uuid, ${act}::text, ${b.reason}::text) AS j`);
    const ledger = act === 'pay'
      ? await this.one(Prisma.sql`SELECT pmo_milestone_post_ledger(${id}::uuid) AS j`) : null;
    return { ...r, ledger };
  }

  // SET-13 launch scenarios + orchestration readiness
  async launchScenarios() { return this.one(Prisma.sql`SELECT launch_scenario_json() AS j`); }
  async launchSave(raw: unknown) {
    const b = parse(z.object({ kind: z.string().trim().min(1).max(40), body: z.record(z.string(), z.unknown()), reason }).strict(), raw);
    return this.one(Prisma.sql`SELECT launch_scenario_save(${b.kind}::text, ${JSON.stringify(b.body)}::jsonb, ${b.reason}::text) AS j`);
  }
  async launchCompare(q: Record<string, unknown>) {
    const codes = String(q.codes ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10);
    return this.one(Prisma.sql`SELECT scenario_compare_json(${codes}::text[]) AS j`);
  }
  async launchPromote(code: string, raw: unknown) {
    const b = parse(z.object({ reason }).strict(), raw);
    return this.one(Prisma.sql`SELECT scenario_promote(${code}::text, ${b.reason}::text) AS j`);
  }
  async launchApprove(code: string, raw: unknown) {
    const b = parse(z.object({ reason }).strict(), raw);
    return this.one(Prisma.sql`SELECT scenario_approve(${code}::text, ${b.reason}::text) AS j`);
  }
  async waveReadiness(q: Record<string, unknown>) {
    const wave = typeof q.wave === 'string' ? q.wave : null;
    return this.one(Prisma.sql`SELECT material_readiness_json(${wave}::text) AS j`);
  }
  async orchestrationReadiness(rawId: string) {
    const id = parse(uuidSchema, rawId);
    return this.one(Prisma.sql`SELECT project_orchestration_readiness_json(${id}::uuid) AS j`);
  }

  // SET-08 / SET-21 activation packs + health
  async activationPacks(auth: AuthContext) {
    await this.admin(auth);
    const items = await this.rows(Prisma.sql`SELECT code, name_en, name_ar, description_en, description_ar FROM activation_packs WHERE is_active ORDER BY code`);
    const runs = await this.rows(Prisma.sql`SELECT id, pack_code, action, reason, created_at, undone_at FROM activation_pack_runs ORDER BY created_at DESC LIMIT 50`);
    return { items, runs };
  }
  async activationPreview(auth: AuthContext, code: string) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT activation_pack_preview(${code}::text) AS j`);
  }
  async activationApply(auth: AuthContext, code: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    const b = parse(z.object({ reason, override_reason: reason.optional() }).strict(), raw);
    return this.one(Prisma.sql`SELECT activation_pack_apply(${code}::text, ${b.reason}::text, ${b.override_reason ?? null}::text) AS j`);
  }
  async activationUndo(auth: AuthContext, rawId: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    const id = parse(uuidSchema, rawId);
    const b = parse(z.object({ reason }).strict(), raw);
    return this.one(Prisma.sql`SELECT activation_pack_undo(${id}::uuid, ${b.reason}::text) AS j`);
  }
  async activationCheck(auth: AuthContext, key: string) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT setting_activation_check(${key}::text) AS j`);
  }
  async settingsHealth(auth: AuthContext) {
    await this.admin(auth);
    const r = await this.db.tx.$queryRaw<{ j: Json[] }[]>(Prisma.sql`SELECT settings_health_json() AS j`);
    return { items: r[0]?.j ?? [] };
  }
  async settingsHealthRun(auth: AuthContext) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    return this.one(Prisma.sql`SELECT settings_health_run() AS j`);
  }

  // PMO-22 WBS templates / copy-from-project seam
  async wbsTemplates() {
    const r = await this.db.tx.$queryRaw<{ j: Json[] }[]>(Prisma.sql`SELECT wbs_templates_json() AS j`);
    return { items: r[0]?.j ?? [] };
  }
  async wbsApplyTemplate(auth: AuthContext, site: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const siteId = parse(uuidSchema, site);
    const b = parse(z.object({ template_code: z.string().trim().min(1).max(40), reason }).strict(), raw);
    const nodes = await this.rows(Prisma.sql`
      SELECT node_code, kind, name_en, name_ar, dictionary, acceptance, duration_days, raci_role
        FROM wbs_template_nodes WHERE template_code = ${b.template_code}::text ORDER BY sort_order`);
    let created = 0;
    for (const n of nodes) {
      await this.db.tx.$executeRaw(Prisma.sql`
        INSERT INTO pmo_wbs_nodes (site_id, node_kind, name_en, name_ar, dictionary_description,
          acceptance_criteria, created_by)
        VALUES (${siteId}::uuid, ${String(n.kind)}::text, ${String(n.name_en)}::text, ${String(n.name_ar)}::text,
          ${String(n.dictionary ?? '')}::text, ${String(n.acceptance ?? '')}::text, ${auth.user.id}::uuid)`);
      created += 1;
    }
    return { template_code: b.template_code, site_id: siteId, created };
  }

  // PMO-26 content library
  async contentLibrary(q: Record<string, unknown>) {
    const kind = typeof q.kind === 'string' && q.kind ? q.kind : null;
    const r = await this.db.tx.$queryRaw<{ j: Json[] }[]>(Prisma.sql`SELECT pmo_content_library_json(${kind}::text) AS j`);
    return { items: r[0]?.j ?? [] };
  }
  async contentSave(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({
      id: uuidSchema.optional(),
      kind: z.enum(['prompt', 'letter', 'minutes', 'report_text', 'mistakes_guide']),
      title_en: z.string().trim().min(1).max(200), title_ar: z.string().trim().min(1).max(200),
      body_en: z.string().max(20000), body_ar: z.string().max(20000),
      variables: z.array(z.string().max(40)).max(20).default([]),
      is_archived: z.boolean().default(false), reason,
    }).strict(), raw);
    if (b.id) {
      const items = await this.rows(Prisma.sql`
        UPDATE pmo_content_library SET kind=${b.kind}::text, title_en=${b.title_en}::text, title_ar=${b.title_ar}::text,
          body_en=${b.body_en}::text, body_ar=${b.body_ar}::text, variables=${b.variables}::text[],
          is_archived=${b.is_archived}::boolean, updated_at=now(), row_version=row_version+1
         WHERE id=${b.id}::uuid RETURNING *`);
      return items[0] ?? {};
    }
    const items = await this.rows(Prisma.sql`
      INSERT INTO pmo_content_library (kind,title_en,title_ar,body_en,body_ar,variables,created_by)
      VALUES (${b.kind}::text,${b.title_en}::text,${b.title_ar}::text,${b.body_en}::text,${b.body_ar}::text,
        ${b.variables}::text[],${auth.user.id}::uuid) RETURNING *`);
    return items[0] ?? {};
  }

  // PMO-17 vendor SLA + gate presets
  async vendorSla() {
    const rules = await this.rows(Prisma.sql`SELECT * FROM vendor_sla_rules ORDER BY created_at DESC LIMIT 200`);
    const scorecards = await this.rows(Prisma.sql`SELECT * FROM vendor_scorecards ORDER BY generated_at DESC LIMIT 200`);
    return { rules, scorecards };
  }
  async vendorSlaSave(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({
      name_en: z.string().trim().min(1).max(160), name_ar: z.string().trim().min(1).max(160),
      metric: z.string().trim().min(1).max(80), threshold: z.number(),
      deduction_pct: z.number().min(0).max(100), period: z.enum(['weekly', 'monthly', 'quarterly']),
      is_active: z.boolean().default(true), reason,
    }).strict(), raw);
    const items = await this.rows(Prisma.sql`
      INSERT INTO vendor_sla_rules (name_en,name_ar,metric,threshold,deduction_pct,period,is_active,created_by)
      VALUES (${b.name_en}::text,${b.name_ar}::text,${b.metric}::text,${b.threshold}::numeric,
        ${b.deduction_pct}::numeric,${b.period}::text,${b.is_active}::boolean,${auth.user.id}::uuid) RETURNING *`);
    return items[0] ?? {};
  }
  async vendorScorecardGenerate(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    const b = parse(z.object({ vendor_name: z.string().trim().min(1).max(160), period_label: z.string().trim().min(1).max(40), reason }).strict(), raw);
    const rules = await this.rows(Prisma.sql`SELECT count(*)::int AS n FROM vendor_sla_rules WHERE is_active`);
    const score = Number(rules[0]?.n ?? 0) > 0 ? 100 : 0;
    const items = await this.rows(Prisma.sql`
      INSERT INTO vendor_scorecards (vendor_name, period_label, score, detail)
      VALUES (${b.vendor_name}::text, ${b.period_label}::text, ${score}::numeric,
        ${JSON.stringify({ active_rules: rules[0]?.n ?? 0 })}::jsonb)
      ON CONFLICT (vendor_name, period_label) DO UPDATE SET score = EXCLUDED.score, generated_at = now()
      RETURNING *`);
    return items[0] ?? {};
  }
  async gatePresets() {
    const items = await this.rows(Prisma.sql`SELECT code, name_en, name_ar, gates FROM pmo_gate_presets ORDER BY code`);
    return { items };
  }

  // PMO-18 EVM + register fold (settings-backed doors)
  async dashboardEvm() {
    return this.one(Prisma.sql`SELECT dashboard_evm_json() AS j`);
  }
  /** GET /settings/label-gaps (SET-20, 12936). */
  async labelGaps(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT settings_label_gaps_json() AS j`);
  }
  /** GET /settings/system-values/engines (SET-18, 12936): read-only paths. */
  async enginePaths(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT system_engine_paths_json() AS j`);
  }
  /** POST /settings/system-values/signing-key (SET-18): generate the sealed
   * signing key inside Settings through its door when present. */
  async signingKey(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    const b = parse(z.object({ reason }).strict(), raw);
    const present = await this.rows(Prisma.sql`
      SELECT to_regprocedure('public.admin_create_settings_transfer_key(text)') IS NOT NULL AS ok`);
    if (!present[0]?.ok) return { available: false, note: 'sealed signing-key door not present yet' };
    return this.one(Prisma.sql`SELECT admin_create_settings_transfer_key(${b.reason}::text) AS j`);
  }
  async dashboardEvmSite(site: string) {
    const id = parse(uuidSchema, site);
    return this.one(Prisma.sql`SELECT pmo_evm_availability(${id}::uuid) AS j`);
  }
  async registerFold() {
    const s = await this.one(Prisma.sql`
      SELECT coalesce((SELECT value FROM settings WHERE key='register.fold'), '{"enabled":false}'::jsonb) AS j`);
    return { enabled: (s as Json).enabled === true, setting: s };
  }

  // PMO-25 specialist surfaces switch
  async specialistSurfaces() {
    const s = await this.one(Prisma.sql`
      SELECT coalesce((SELECT value FROM settings WHERE key='system.specialist_surfaces'), '{"enabled":false}'::jsonb) AS j`);
    const tick = await this.rows(Prisma.sql`SELECT specialist_tick_allowed('plc-surfaces') AS ok`)
      .catch(() => [{ ok: false }]);
    return { enabled: (s as Json).enabled === true, tick_allowed: tick[0]?.ok === true,
      surfaces: ['plc-surfaces', 'plc-foundation', 'plc32', 'pmo14', 'wbs21', 'perf57', 'plcask11', 'plc-external9', 'report22'] };
  }

  // PMO-20 My Day benefit/risk boxes
  async myDayPmo(auth: AuthContext) {
    const benefits = await this.one(Prisma.sql`SELECT pmo_benefit_reviews_due(current_date) AS j`).catch(() => ({}));
    const risks = await this.rows(Prisma.sql`
      SELECT id, title_en, title_ar, due_date, status FROM pmo_risk_responses
       WHERE owner_id = ${auth.user.id}::uuid AND due_date < current_date
         AND coalesce(status,'open') NOT IN ('done','closed')
       ORDER BY due_date LIMIT 50`).catch(() => [] as Json[]);
    return { benefit_reviews: benefits, risk_escalations: risks };
  }
}
