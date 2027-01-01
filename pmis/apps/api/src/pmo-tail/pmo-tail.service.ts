import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

const reason = z.string().trim().min(3).max(1000);
type Json = Record<string, unknown>;

/**
 * PMO/settings tail (batch 1D path C, migrations 202612310701-202612310705): the production
 * callers for demand drain, payment milestones, launch scenarios, activation
 * packs, settings health, WBS templates, content library, vendor SLA, EVM and
 * register fold. Rules live in the SQL doors; this service validates shape and
 * checks the caller's grant.
 */
@Injectable()
export class PmoTailService {
  constructor(private readonly db: DbDoorService, private readonly access: AccessService) {}

  private async one(sql: Prisma.Sql): Promise<Json> {
    const r = await this.db.queryRows<{ j: Json }[]>(sql);
    return (r[0]?.j ?? {}) as Json;
  }
  private async rows(sql: Prisma.Sql): Promise<Json[]> {
    return this.db.queryRows<Json[]>(sql);
  }
  private async admin(auth: AuthContext) { await this.access.requireModuleView(auth, 'admin.settings'); }

  // PMO-15 demand -> project
  async demandCreateNow(auth: AuthContext, rawId: string) {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const r = await this.db.queryRows<{ pid: string | null }[]>(
      Prisma.sql`SELECT pmo_demand_create_project(${id}::uuid, ${auth.user.id}::uuid, true) AS pid`);
    return { demand_id: id, project_id: r[0]?.pid ?? null, queued: !r[0]?.pid };
  }
  async demandCapacity(q: Record<string, unknown>) {
    const b = parse(z.object({ site_id: uuidSchema, amount: z.coerce.number().min(0).optional() }).strict(),
      { site_id: q.site_id, amount: q.amount });
    return this.one(Prisma.sql`SELECT pmo_demand_intake_capacity(${b.site_id}::uuid, ${b.amount ?? null}::numeric) AS j`);
  }
  async demandQueue(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT pmo_demand_project_queue_json() AS j`);
  }

  // PMO-21 payment milestones
  async milestones(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'dashboard');
    await this.access.requireDashboardTab('pmo');
    return this.one(Prisma.sql`SELECT pmo_payment_milestones_json() AS j`);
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
    return this.one(Prisma.sql`SELECT activation_packs_json() AS j`);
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
    const r = await this.db.queryRows<{ j: Json[] }[]>(Prisma.sql`SELECT settings_health_json() AS j`);
    return { items: r[0]?.j ?? [] };
  }
  async settingsHealthRun(auth: AuthContext) {
    await this.access.requireAdmin('settings', 'edit'); void auth;
    return this.one(Prisma.sql`SELECT settings_health_run() AS j`);
  }

  // PMO-22 WBS templates / copy-from-project seam
  async wbsTemplates(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT wbs_templates_checked_json() AS j`);
  }
  async wbsApplyTemplate(auth: AuthContext, site: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const siteId = parse(uuidSchema, site);
    const b = parse(z.object({ template_code: z.string().trim().min(1).max(40), reason }).strict(), raw);
    void auth;
    return this.one(Prisma.sql`SELECT wbs_template_apply_json(${siteId}::uuid, ${b.template_code}::text, ${b.reason}::text) AS j`);
  }

  // PMO-26 content library
  async contentLibrary(auth: AuthContext, q: Record<string, unknown>) {
    await this.admin(auth);
    const kind = typeof q.kind === 'string' && q.kind ? q.kind : null;
    return this.one(Prisma.sql`SELECT pmo_content_library_checked_json(${kind}::text) AS j`);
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
    void auth;
    return this.one(Prisma.sql`SELECT pmo_content_library_save_json(${JSON.stringify(b)}::jsonb) AS j`);
  }

  // PMO-17 vendor SLA + gate presets
  async vendorSla(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT vendor_sla_json() AS j`);
  }
  async gatePresets(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT pmo_gate_presets_json() AS j`);
  }

  // PMO-18 EVM + register fold (settings-backed doors)
  async dashboardEvm() {
    return this.one(Prisma.sql`SELECT dashboard_evm_json() AS j`);
  }
  /** GET /settings/label-gaps (SET-20, 202612310706). */
  async labelGaps(auth: AuthContext) {
    await this.admin(auth);
    return this.one(Prisma.sql`SELECT settings_label_gaps_json() AS j`);
  }
  /** GET /settings/system-values/engines (SET-18, 202612310706): read-only paths. */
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
    const tick = await this.rows(Prisma.sql`SELECT specialist_tick_allowed('plc-surfaces') AS ok`);
    return { enabled: (s as Json).enabled === true, tick_allowed: tick[0]?.ok === true,
      surfaces: ['plc-surfaces', 'plc-foundation', 'plc32', 'pmo14', 'wbs21', 'perf57', 'plcask11', 'plc-external9', 'report22'] };
  }

  // PMO-20 My Day benefit/risk boxes
  async myDayPmo(auth: AuthContext) {
    void auth;
    return this.one(Prisma.sql`SELECT pmo_my_day_json() AS j`);
  }
}
