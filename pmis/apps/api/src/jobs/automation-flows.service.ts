import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService, type Tx } from '../db/db.service';
import { RuleSaveService } from '../platform/rule-save.service';
import { MODULES } from '../permissions/catalogue';
import { customModuleDefs } from '../permissions/custom-modules';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { EVENT_COVERAGE_SOURCES, resolveEngineConflicts } from './event-coverage-registry';
import type { AuthContext } from '../auth/auth.types';
import {
  analyzeWorkflowRuns,
  safeReplayPlan,
  workflowInstanceTrace,
  type SafeReplayPlan,
  type WorkflowInstanceTrace,
  type WorkflowObservabilityReport,
  type WorkflowObservabilitySettings,
  type WorkflowRunRecord,
} from './workflow-observability';
import {
  knowledgeGovernanceQueue,
  type KnowledgeGovernanceItem,
  type KnowledgeGovernanceSettings,
  type KnowledgeItemFacts,
} from './knowledge-governance';

/**
 * I-1 automation builder, stage 1 (migration 4297, contract 0.15.4297, spec I-1 #3070): one rule = trigger + conditions + actions. The database owns
 * the rules, the closed trigger/action checks, the fire journal and the actions; this service shapes the calls, validates the conditions tree
 * against the register whitelist (FilterCatalogService, the saved-views grammar) and drives the daily run. This is the one orchestration
 * registry: PMO/engine/record events enter through automation_emit_event, scheduled/state/date/idle/weekly triggers through the daily
 * pending scan, and actions notify/escalate/email/webhook/assign/transition/create/fill/comment/link_proposal/pm_draft execute under
 * the automation.orchestration settings (all OFF by default). A rule never writes an approved record in place. Rules start OFF.
 * 99982 (the #4127 differences inside this engine): entry_holders audience (reg_entry_holders of the record's register/region),
 * cross-register rules (register_key optional except date_reached; no conditions tree then), version_created, armed_at anti-flood
 * on state/version triggers, four seeded OFF starter rules, and the record Automations tab (forRecord).
 */

const reason = z.string().trim().min(3).max(1000);

const ruleSchema = z.object({
  code: z.string().min(2).max(61),
  name_en: z.string().max(200),
  name_ar: z.string().max(200),
  trigger: z.record(z.string(), z.unknown()),
  conditions: z.record(z.string(), z.unknown()).nullish(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
  enabled: z.boolean().optional(),
}).strict();

const bodySchema = z.intersection(ruleSchema, z.object({ reason }));

interface AutomationFlow {
  id: string; code: string; name_en: string; name_ar: string;
  trigger: Record<string, unknown>; conditions: Record<string, unknown> | null; actions: Record<string, unknown>[];
  enabled: boolean; is_starter: boolean; armed_at: string | null; version: number; created_at: string; updated_at: string;
}

interface PendingRow {
  rule_id: string; code: string; trigger: Record<string, unknown>; conditions: Record<string, unknown> | null;
  actions: Record<string, unknown>[]; period_key: string; target: string; target_kind: string;
}

@Injectable()
export class AutomationFlowsService extends RuleSaveService<typeof bodySchema> {
  constructor(
    db: DbService,
    access: AccessService,
    private readonly filters: FilterCatalogService,
  ) {
    super(db, access, {
      schema: bodySchema,
      adminDetail: 'Only a System Admin manages the automation rules.',
      saveSql: (rule, r, id, version) => Prisma.sql`
        SELECT admin_automation_flow_save(${JSON.stringify(rule)}::jsonb, ${r}::text, ${id}::uuid, ${version}::int) AS j`,
      validate: (b) => this.validateConditions(b as never),
    });
  }

  /** GET /settings/automation-flows: the rules, the alert rules of the two reused kinds and the link triggers (read through), plus the form catalogues.
   * The register catalogue lists enabled definitions only: the 7 matrix-only definitions
   * (procurement_hlc, permits_hse_te/acq/om, quality_te, site_creation, daily_plan) never
   * appear as operational registers. DEFERRED (declared, not wired): link_triggers are
   * manual/suggestive only -- a trigger proposes, a human applies; no automatic write. */
  async get() {
    await this.requireAdmin();
    const data = (await this.db.tx.$queryRaw<{ j: { rules: AutomationFlow[]; alert_rules: unknown[]; link_triggers: unknown; orchestration: Record<string, unknown>; governance: Record<string, unknown>; event_bus: Record<string, unknown>; event_coverage: Record<string, unknown> } }[]>(Prisma.sql`SELECT automation_flows_json() || jsonb_build_object('governance', governance_automation_settings_json(), 'event_bus', automation_event_bus_json(50), 'event_coverage', automation_event_coverage_json()) AS j`))[0]!.j;
    const registers = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions WHERE is_active AND enabled ORDER BY sort_order`);
    const date_fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; label_en: string; label_ar: string | null }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.label_en, f.label_ar FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND d.enabled AND f.field_type = 'date' ORDER BY d.sort_order, f.sort_order`);
    const groups = await this.db.tx.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`SELECT id::text AS id, name FROM groups WHERE is_active ORDER BY name`);
    const roles = await this.db.tx.$queryRaw<{ code: string; name_en: string }[]>(Prisma.sql`SELECT code, name_en FROM roles WHERE is_active ORDER BY code`);
    const schedules = (await this.db.tx.$queryRaw<{ j: { schedules: unknown[] } }[]>(Prisma.sql`SELECT pm_schedules_json() AS j`))[0]!.j.schedules;
    const users = await this.db.tx.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`
      SELECT id::text AS id, coalesce(email, id::text) AS name
      FROM users WHERE status = 'active' AND deleted_at IS NULL AND NOT is_break_glass ORDER BY name LIMIT 500`);
    const fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; label_en: string; label_ar: string | null }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.label_en, f.label_ar FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND d.enabled AND f.is_active AND NOT f.derived ORDER BY d.sort_order, f.sort_order`);
    return {
      ...data,
      catalogue: {
        triggers: [
          { kind: 'state_changed', params: ['register_key', 'to'] },
          { kind: 'date_reached', params: ['register_key', 'date_field', 'days_before', 'days_after'] },
          { kind: 'record_idle', params: ['register_key', 'state', 'days'] },
          { kind: 'version_created', params: ['register_key'] },
          { kind: 'weekly_status_missing', params: [] },
          { kind: 'pmo_event', params: ['event'] },
          { kind: 'engine_event', params: ['source', 'event'] },
          { kind: 'record_event', params: ['register_key', 'event', 'field'] },
          { kind: 'scheduled', params: ['every_hours'] },
          { kind: 'settings_changed', params: ['setting_key', 'key_prefix'] },
        ],
        pmo_events: ['gate_decided', 'demand_accepted'],
        record_events: ['created', 'updated', 'field_changed'],
        states: ['submitted', 'in_review', 'approved', 'returned'],
        record_states: ['entry', 'in_review', 'in_approval', 'approved'],
        audiences: ['system_admin', 'module', 'group', 'role', 'ball_holder', 'entry_holders', 'explicit'],
        action_types: ['notify', 'escalate', 'email', 'webhook', 'assign', 'transition', 'create', 'fill', 'comment', 'link_proposal', 'pm_draft'],
        engine_sources: EVENT_COVERAGE_SOURCES,
        registers,
        date_fields,
        fields,
        users,
        groups,
        roles,
        schedules,
        modules: [...MODULES, ...(await customModuleDefs(this.db, true))].map((m) => ({ key: m.key, name_en: m.name_en })),
      },
    };
  }

  /** The conditions tree, validated against the register whitelist of the trigger (the database checks only its shape). */
  private async validateConditions(rule: z.infer<typeof ruleSchema>): Promise<void> {
    const trigger = rule.trigger as Record<string, unknown>;
    if (rule.conditions === undefined || rule.conditions === null) return;
    const registerKey = trigger.register_key;
    if (typeof registerKey !== 'string' || !registerKey) {
      throw problems.validation([{ path: '/conditions', code: 'invalid', message: 'Conditions need a trigger with a register_key; a cross-register rule takes no conditions.' }]);
    }
    await this.filters.validate(`register-${registerKey}`, rule.conditions, '/conditions');
  }

  /** PUT /settings/automation-flows/orchestration-settings: master + per-action + event-intake switches (all OFF by default, reason, audited). */
  async setOrchestration(raw: unknown) {
    await this.requireAdmin();
    const schema = z.object({
      enabled: z.boolean(), assign: z.boolean(), transition: z.boolean(), create: z.boolean(), fill: z.boolean(),
      comment: z.boolean(), escalate: z.boolean(), email: z.boolean(), webhook: z.boolean(), event_intake: z.boolean(),
      outbox: z.boolean().default(false),
      outbox_max_attempts: z.number().int().min(1).max(20).default(5),
      outbox_retry_minutes: z.number().int().min(1).max(1440).default(15),
      outbox_batch: z.number().int().min(1).max(500).default(100),
      outbox_dead_letter_auto: z.boolean().default(false),
      outbox_dead_letter_delay_minutes: z.number().int().min(1).max(10080).default(60),
      outbox_dead_letter_max_replays: z.number().int().min(0).max(10).default(3),
      reason,
    }).strict();
    const b = parse(schema, raw);
    const { reason: r, ...cfg } = b;
    const out = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_set_automation_orchestration_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text) AS j`);
    return out[0]!.j;
  }

  /** PUT /settings/automation-flows/governance-settings: five governance automations, complete settings, all OFF by default. */
  async setGovernance(raw: unknown) {
    await this.requireAdmin();
    const strings = z.array(z.string().trim().min(1).max(100)).max(200);
    const base = { enabled: z.boolean(), max_per_run: z.number().int().min(1).max(1000) };
    const schema = z.object({
      enabled: z.boolean(), notify_admins: z.boolean(), max_actions_per_run: z.number().int().min(1).max(1000),
      approval: z.object({ ...base, escalate_after_days: z.number().int().min(0).max(365), auto_approve_after_days: z.number().int().min(0).max(365),
        allow_final: z.boolean(), registers: strings, max_level: z.number().int().min(1).max(9), exclude_returned: z.boolean(), notify_ball_holder: z.boolean() }).strict(),
      duplicate: z.object({ ...base, min_confidence: z.number().int().min(50).max(100), party_types: strings }).strict(),
      data_quality: z.object({ ...base, registers: strings, states: z.array(z.enum(['entry', 'in_review'])).max(2),
        trim: z.boolean(), collapse_spaces: z.boolean(), empty_to_null: z.boolean(), lower_email: z.boolean() }).strict(),
      quarantine: z.object({ ...base, min_age_hours: z.number().int().min(0).max(8760), profiles: strings, allow_skipped: z.boolean() }).strict(),
      permission: z.object({ ...base, renew_within_days: z.number().int().min(0).max(365), extend_days: z.number().int().min(1).max(365),
        max_renewals: z.number().int().min(0).max(99), include_assignments: z.boolean(), include_delegations: z.boolean(), exclude_system_admins: z.boolean() }).strict(),
      reason,
    }).strict();
    const b = parse(schema, raw);
    const { reason: r, ...cfg } = b;
    const out = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_set_governance_automation_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text) AS j`);
    return out[0]!.j;
  }

  /** GET /settings/automation-flows/event-bus: ordered bus health and the dead-letter list (4298). System Admin; reads only. */
  async eventBus() {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_event_bus_json(50) AS j`))[0]!.j;
  }

  /** POST /settings/automation-flows/event-bus/{seq}/replay: re-queue one dead letter, reason, audited, idempotent (4298). */
  async replayEvent(seq: string, raw: unknown) {
    await this.requireAdmin();
    if (!/^[0-9]{1,18}$/.test(seq)) throw problems.validation([{ path: '/seq', code: 'invalid', message: 'The event sequence.' }]);
    const b = parse(z.object({ reason }).strict(), raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_automation_event_replay(${seq}::bigint, ${b.reason}::text) AS j`))[0]!.j;
  }

  /**
   * Gaps 4+5 (999996): Meeting Action Items -> Tasks and the
   * Readiness/Handover -> As-Built -> Warranty/DLP -> Lessons chain.
   * Settings are complete and OFF by default; execution is the database
   * chain over the one automation_event_outbox (dedupe, retry, dead-letter,
   * mandatory gates). AI-extracted items create nothing until a human
   * confirms them (HITL, can_execute=false).
   */
  async chainSettings() {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_chain_settings_json() AS j`))[0]!.j;
  }

  async saveChainSettings(raw: unknown) {
    await this.requireAdmin();
    const bool = z.boolean();
    const schema = z.object({
      enabled: bool,
      meeting_actions: z.object({
        enabled: bool, create_task_on_confirm: bool, create_task_on_manual_add: bool,
        register_meetings_enabled: bool,
        task_def_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/).nullable(),
        require_owner: bool, require_due: bool,
        default_due_days: z.number().int().min(1).max(365),
        missing_owner_policy: z.enum(['escalate', 'block']),
        missing_due_policy: z.enum(['default', 'escalate', 'block']),
        missing_site_policy: z.enum(['escalate', 'block']),
        notify_owner: bool, notify_organizer_on_escalation: bool,
      }).strict(),
      handover_chain: z.object({
        enabled: bool, generate_as_built_on_handover_approved: bool,
        generate_warranty_on_as_built_approved: bool,
        generate_lessons_on_warranty_approved: bool,
        generate_lessons_on_dlp_close: bool,
        require_handover_complete_before_warranty: bool,
        handover_requires_om_acceptance: bool, handover_requires_hoto: bool,
        require_as_built_approved_before_warranty: bool,
        require_lessons_before_dlp_close: bool, lessons_must_be_approved: bool,
        lessons_mandatory: bool, block_on_open_critical_ncr: bool,
        warranty_months: z.number().int().min(1).max(240),
        warranty_start_basis: z.enum(['PAC', 'Install', 'OnAir']),
      }).strict(),
      reason,
    }).strict();
    const b = parse(schema, raw);
    const { reason: r, ...cfg } = b;
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_save_chain_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text) AS j`))[0]!.j;
  }

  /** POST /settings/automation-flows/chain-drain: drain due chain Outbox events now (System Admin). */
  /** POST /settings/automation-flows/warranty-dedupe (AUTO-10, 12934):
   * void duplicate current SiteDlp warranties per site, admin door. */
  async warrantyDedupe(raw: unknown) {
    const b = raw as { site_id?: string; reason?: string };
    if (!b?.reason || b.reason.trim().length < 3) throw new Error('reason is required');
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT warranty_dlp_dedupe_json(${b.site_id ?? null}::uuid, ${b.reason.trim()}::text) AS j`,
    ))[0]!.j;
  }

  async chainDrain() {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT chain_outbox_drain(100) AS j`))[0]!.j;
  }

  /** POST /settings/automation-flows/chain/{seq}/replay: re-queue one dead chain event (reason, audited). */
  async chainReplay(seq: string, raw: unknown) {
    await this.requireAdmin();
    if (!/^[0-9]{1,18}$/.test(seq)) throw problems.validation([{ path: '/seq', code: 'invalid', message: 'The event sequence.' }]);
    const b = parse(z.object({ reason }).strict(), raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_chain_replay(${seq}::bigint, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** GET /settings/automation-flows/chain-status/{kind}/{id}: chain state; visibility re-checked in the database. */
  async chainStatus(kind: string, id: string) {
    if (!['meeting_action', 'record'].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id)) {
      throw problems.validation([{ path: '/kind', code: 'invalid', message: 'kind is meeting_action or record, with a record id.' }]);
    }
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT chain_status_json(${kind}::text, ${id}::uuid) AS j`))[0]!.j;
  }

  /** GET /settings/automation-flows/governance-preview: candidate counts, writes nothing. */
  async governancePreview() {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT governance_automation_preview() AS j`))[0]!.j;
  }

  /** POST /settings/automation-flows: create a rule (starts OFF). PUT /settings/automation-flows/{id} (If-Match): update a rule. Both in RuleSaveService. */

  private async one(id: string): Promise<AutomationFlow> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    const data = (await this.db.tx.$queryRaw<{ j: { rules: AutomationFlow[] } }[]>(Prisma.sql`SELECT automation_flows_json() AS j`))[0]!.j;
    const rule = data.rules.find((x) => x.id === id);
    if (!rule) throw problems.notFound();
    return rule;
  }

  /** GET /settings/automation-flows/{id}/preview: what the rule would do today, evaluated exactly as the run evaluates it. Writes nothing. */
  async preview(id: string) {
    await this.requireAdmin();
    const rule = await this.one(id);
    const pending = (await this.db.tx.$queryRaw<{ period_key: string; target: string; target_kind: string }[]>(Prisma.sql`
      SELECT period_key, target, target_kind FROM automation_flow_pending(${id}::uuid, NULL, true)`));
    let targets = pending;
    if (rule.conditions && typeof rule.trigger.register_key !== 'string') targets = [];
    else if (rule.conditions) {
      const where = await this.filters.compileSystem(`register-${String(rule.trigger.register_key)}`, rule.conditions);
      if (where) {
        const kept = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT r.id::text AS id FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
          WHERE r.id = ANY(${targets.filter((t) => t.target_kind === 'record').map((t) => t.target)}::uuid[]) AND ${where}`);
        const keep = new Set(kept.map((k) => k.id));
        targets = targets.filter((t) => t.target_kind !== 'record' || keep.has(t.target));
      }
    }
    // Targets already fired in the current period are not counted again.
    const log = (await this.db.tx.$queryRaw<{ j: { fires: { period_key: string; target: string }[] } }[]>(Prisma.sql`
      SELECT automation_flow_log_json(${id}::uuid, 200) AS j`))[0]!.j;
    const fired = new Set(log.fires.map((f) => `${f.period_key}\x00${f.target}`));
    targets = targets.filter((t) => !fired.has(`${t.period_key}\x00${t.target}`));
    const recordIds = targets.filter((t) => t.target_kind === 'record').map((t) => t.target);
    const labels = recordIds.length
      ? new Map((await this.db.tx.$queryRaw<{ id: string; label: string | null }[]>(Prisma.sql`
          SELECT r.id::text AS id, coalesce(s.site_code || ' / ', '') || d.name_en || ' v' || r.version_no AS label
          FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key
          LEFT JOIN sites s ON s.id = r.site_id WHERE r.id = ANY(${recordIds}::uuid[])`)).map((r) => [r.id, r.label]))
      : new Map<string, string | null>();
    const shown = targets.slice(0, 50);
    return {
      rule_id: id,
      dry_run: true,
      enabled: rule.enabled,
      is_starter: rule.is_starter,
      armed_at: rule.armed_at,
      total: targets.length,
      targets: shown.map((t) => ({ period_key: t.period_key, target: t.target, target_kind: t.target_kind, label: labels.get(t.target) ?? null })),
      actions: rule.actions,
    };
  }

  /** GET /settings/automation-flows/{id}/log: the fire log of one rule. System Admin. */
  async log(id: string) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_flow_log_json(${id}::uuid, 50) AS j`))[0]!.j;
  }

  /**
   * The daily run (jobs.service, automationFlows step): the pending targets of every enabled rule, narrowed by each rule's compiled conditions,
   * fired one by one (the database claims each fire row, so a second run adds nothing), then one PM draft per pm action of a rule that fired.
   * Runs inside the job's transaction (tx); the condition compile reads configuration on the plain client, as the KPI values of alertRules do.
   */
  async runDaily(tx: Tx): Promise<number> {
    // Gaps 4+5 (999996): chain events first, so the generic drain never
    // fires a meeting/handover chain row as a flow. The chain drain
    // passes the tower gate (999998) and parks blocked/skipped rows
    // pending for re-evaluation instead of marking them done.
    const chain = await tx.$queryRaw<{ j: { done?: number } }[]>`SELECT chain_outbox_drain() AS j`;
    // P4: drain due transactional-outbox events (no-op while the outbox switch is OFF).
    const drained = await tx.$queryRaw<{ j: { done?: number } }[]>`SELECT automation_outbox_drain() AS j`;
    const pendingAll = await tx.$queryRaw<PendingRow[]>(Prisma.sql`SELECT * FROM automation_flows_pending()`);
    // Item 29: pending fires pass through the one conflict resolver before
    // any execution. An exact echo (same rule, period and target) is
    // suppressed so it cannot fire twice; different rules on the same
    // target keep their own slot. The database claim is the second guard.
    const pendingReactions = pendingAll.map((row) => ({
      engine: 'automation_flows' as const, target: row.target,
      field: `${row.rule_id}|${row.period_key}`,
      value: row.actions.map((a) => String(a.type ?? '')),
      refId: `${row.rule_id}|${row.period_key}|${row.target}`,
    }));
    const acceptedPending = new Set(resolveEngineConflicts(pendingReactions).accepted);
    const pending = pendingAll.filter((_, i) => acceptedPending.has(pendingReactions[i]!));
    let total = Number(drained[0]?.j?.done ?? 0) + Number(chain[0]?.j?.done ?? 0);
    const gov = await tx.$queryRaw<{ j: { total?: number } }[]>`SELECT governance_automation_run() AS j`;
    total += Number(gov[0]?.j?.total ?? 0);
    const byRule = new Map<string, PendingRow[]>();
    for (const p of pending) byRule.set(p.rule_id, [...(byRule.get(p.rule_id) ?? []), p]);
    for (const rows of byRule.values()) {
      const first = rows[0]!;
      let targets = rows;
      if (first.conditions && typeof first.trigger.register_key !== 'string') targets = [];
      else if (first.conditions) {
        const where = await this.filters.compileSystem(`register-${String(first.trigger.register_key)}`, first.conditions);
        if (where) {
          const kept = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT r.id::text AS id FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
            WHERE r.id = ANY(${targets.filter((t) => t.target_kind === 'record').map((t) => t.target)}::uuid[]) AND ${where}`);
          const keep = new Set(kept.map((k) => k.id));
          targets = targets.filter((t) => t.target_kind !== 'record' || keep.has(t.target));
        }
      }
      for (const t of targets) {
        total += Number((await tx.$queryRaw<{ n: number }[]>`SELECT automation_flow_fire(${t.rule_id}::uuid, ${t.period_key}::text, ${t.target}::text) AS n`)[0]?.n ?? 0);
      }
      if (targets.length > 0) {
        for (const a of first.actions) {
          if (a.type !== 'pm_draft' || typeof a.schedule_id !== 'string') continue;
          const made = (await tx.$queryRaw<{ id: string | null }[]>`SELECT automation_flow_pm_draft(${first.rule_id}::uuid, ${a.schedule_id}::text) AS id`)[0]?.id;
          if (made) total += 1;
        }
      }
    }
    return total;
  }

  /**
   * GET /register-records/{record_id}/automations (99982): the Automations tab of a record -- what fired for it and the
   * enabled rules watching its register. Not admin-only: the caller must read the record (view on the register's module,
   * in its region and project scope, as the register record door decides); anything else answers 404, never a hint the
   * record exists. record_automations_json checks the same rights again in the database.
   */
  async forRecord(auth: AuthContext, recordId: string) {
    void auth; // region/project scope is read from the request context by AccessService, as in RegistersService
    if (!/^[0-9a-f-]{36}$/i.test(recordId)) throw problems.validation([{ path: '/record_id', code: 'invalid', message: 'The record id.' }]);
    const rows = await this.db.tx.$queryRaw<{ register_key: string; module_key: string; region_id: number | null; is_global: boolean; project_id: string | null }[]>(Prisma.sql`
      SELECT r.register_key, d.module_key, r.region_id, r.is_global, s.project_id::text AS project_id
      FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key
      LEFT JOIN sites s ON s.id = r.site_id WHERE r.id = ${recordId}::uuid`);
    const rec = rows[0];
    if (!rec) throw problems.notFound('The record does not exist or is not visible to you.');
    const regs = await this.access.regions(rec.module_key, 'view');
    if (regs !== null && (regs.length === 0 || (!rec.is_global && (rec.region_id === null || !regs.includes(rec.region_id))))) {
      throw problems.notFound('The record does not exist or is not visible to you.');
    }
    const projs = await this.access.projects(rec.module_key, 'view');
    if (projs !== null && rec.project_id !== null && !projs.includes(rec.project_id)) {
      throw problems.notFound('The record does not exist or is not visible to you.');
    }
    const j = (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT record_automations_json(${recordId}::uuid) AS j`))[0]!.j;
    if (j === null) throw problems.notFound('The record does not exist or is not visible to you.');
    return j;
  }

  /** Workflow observability (off by default, read-only): stuck runs, SLA risk, bottleneck and
   *  failure-rate findings over run records; execution stays with the workflow/orchestration engines. */
  workflowObservability(
    settings: Partial<WorkflowObservabilitySettings> | null | undefined,
    runs: WorkflowRunRecord[],
  ): WorkflowObservabilityReport {
    return analyzeWorkflowRuns(settings, runs);
  }

  /** One workflow/automation instance trace (trigger, steps, waits, errors); read-only. */
  workflowTrace(
    settings: Partial<WorkflowObservabilitySettings> | null | undefined,
    run: WorkflowRunRecord,
  ): WorkflowInstanceTrace {
    return workflowInstanceTrace(settings, run);
  }

  /** Safe replay decision for a failed run (idempotent, attempts-capped; off by default). */
  workflowSafeReplay(
    settings: Partial<WorkflowObservabilitySettings> | null | undefined,
    run: WorkflowRunRecord,
  ): SafeReplayPlan {
    return safeReplayPlan(settings, run);
  }

  /** Knowledge governance queue (off by default, read-only): one prioritized queue over wiki and
   *  lessons; ownership, verification and history stay with their owners. */
  knowledgeGovernance(
    settings: Partial<KnowledgeGovernanceSettings> | null | undefined,
    items: KnowledgeItemFacts[],
  ): KnowledgeGovernanceItem[] {
    return knowledgeGovernanceQueue(settings, items);
  }
}
