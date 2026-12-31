import { Injectable, type OnModuleInit } from '@nestjs/common';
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
import { EVENT_COVERAGE_SOURCES, EVENT_REGISTRY, RECORD_EVENTS, canonicalEvent, resolveEngineConflicts } from './event-coverage-registry';
import { QUEUE_CHANNELS, QUEUE_OUTCOMES, backoffSeconds, classifyOutcome, dedupeKey, normalizeEventName, type QueueChannel, type QueueOutcome } from '../engines/queue';
import type { AuthContext } from '../auth/auth.types';
import { conditionErrors, convertLegacyRule } from './automation-core.rules';
import { CHAIN_PACKS, buildChainPackFlows, chainPackById } from '../common/day0-blueprints.catalogue';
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
export class AutomationFlowsService extends RuleSaveService<typeof bodySchema> implements OnModuleInit {
  /** Bind on boot once every migration has landed (fresh install replays
   * 999606/999607/999610 before the 4297 tables): 999606 claim/outbox
   * triggers + extended validator, 999607 unwired-action drop, 999610
   * legacy save door to save_v2 (task_create/task_complete). */
  async onModuleInit(): Promise<void> {
    try {
      await this.db.tx.$queryRaw`SELECT automation_core_bind() AS j`;
      await this.db.tx.$queryRaw`SELECT automation_tail_bind() AS j`;
      await this.db.tx.$queryRaw`SELECT automation_task_bind() AS j`;
    } catch {
      // Migrations not applied yet in this boot; the next boot binds.
    }
  }

  constructor(
    db: DbService,
    access: AccessService,
    private readonly filters: FilterCatalogService,
  ) {
    super(db, access, {
      schema: bodySchema,
      adminDetail: 'Only a System Admin manages the automation rules.',
      saveSql: (rule, r, id, version) => Prisma.sql`
        SELECT admin_automation_flow_save_v2(${JSON.stringify(rule)}::jsonb, ${r}::text, ${id}::uuid, ${version}::int) AS j`,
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
    const data = (await this.db.tx.$queryRaw<{ j: { rules: AutomationFlow[]; alert_rules: unknown[]; link_triggers: unknown; orchestration: Record<string, unknown>; governance: Record<string, unknown>; event_bus: Record<string, unknown>; event_coverage: Record<string, unknown> } }[]>(Prisma.sql`SELECT automation_flows_json() || jsonb_build_object('governance', governance_automation_settings_json(), 'event_bus', automation_event_bus_json(50), 'event_coverage', automation_event_coverage_json(), 'activation', automation_activation_status()) AS j`))[0]!.j;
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
    const registry = (await this.db.tx.$queryRaw<{ j: { items: unknown[]; sources: string[] } }[]>(
      Prisma.sql`SELECT automation_event_registry_refresh() AS j`))[0]!.j;
    void registry;
    const eventRegistry = (await this.db.tx.$queryRaw<{ j: { items: { source: string; event: string; label_en: string; label_ar: string; subject_fields: string[] }[]; sources: string[] } }[]>(
      Prisma.sql`SELECT automation_event_registry_json() AS j`))[0]!.j;
    return {
      ...data,
      queue_contract: {
        channels: QUEUE_CHANNELS as readonly QueueChannel[],
        outcomes: QUEUE_OUTCOMES as readonly QueueOutcome[],
        dedupe_example: dedupeKey({ channel: 'automation', event: 'task.deleted', subjectId: 'example', op: 'delete', occurrenceId: 'example' }),
        no_listener_outcome: classifyOutcome({ listeners: 0, errors: 0, attempts: 0, maxAttempts: 5 }),
        event_name_example: normalizeEventName('change_control_approved'),
        backoff_ceiling_seconds: [0, 1, 2, 3, 4].map((a) => backoffSeconds(a, 900, 86400, () => 1)),
      },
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
        record_events: [...RECORD_EVENTS],
        states: ['submitted', 'in_review', 'approved', 'rejected'],
        record_states: ['entry', 'in_review', 'in_approval', 'approved'],
        audiences: ['system_admin', 'module', 'group', 'role', 'ball_holder', 'entry_holders', 'explicit'],
        action_types: ['notify', 'escalate', 'email', 'webhook', 'assign', 'transition', 'create', 'fill', 'comment', 'link_proposal', 'pm_draft', 'task_create', 'task_complete'],
        engine_sources: eventRegistry.sources.length ? eventRegistry.sources : EVENT_COVERAGE_SOURCES,
        engine_events: eventRegistry.items.length ? eventRegistry.items : EVENT_REGISTRY,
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

  /** The conditions tree (AUTO-01/22, 999606): the operator whitelist is
   * enforced at save for every trigger kind -- register, cross-register,
   * PMO and engine events (subject.<field> leaves) -- so an operator the
   * SQL evaluator does not support answers 422 and never fires. Register
   * fields are checked against the live field catalogue. */
  private async validateConditions(rule: z.infer<typeof ruleSchema>): Promise<void> {
    await this.validateTriggerEvent(rule);
    if (rule.conditions === undefined || rule.conditions === null) return;
    const errors = conditionErrors(rule.conditions);
    if (errors.length > 0) throw problems.validation(errors);
    const trigger = rule.trigger as Record<string, unknown>;
    const registerKey = trigger.register_key;
    if (typeof registerKey === 'string' && registerKey) {
      const leaves: Record<string, unknown>[] = [];
      const walk = (node: unknown): void => {
        if (!node || typeof node !== 'object') return;
        const n = node as Record<string, unknown>;
        if (Array.isArray(n.items)) { n.items.forEach(walk); return; }
        leaves.push(n);
      };
      walk(rule.conditions);
      const known = new Set(['state', 'record_type', 'register_key', 'entity_id', 'record_id', 'site_id', 'region_id', 'version_no']);
      const codes = leaves.map((l) => String(l.field ?? ''))
        .filter((f) => !f.startsWith('subject.'))
        .map((f) => (f.startsWith('f:') || f.startsWith('c:') ? f.slice(2) : f))
        .filter((f) => !known.has(f));
      if (codes.length > 0) {
        const rows = await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`
          SELECT code FROM register_fields
           WHERE register_key = ${registerKey} AND is_active AND code = ANY(${codes}::text[])`);
        const found = new Set(rows.map((r) => r.code));
        const missing = codes.filter((c) => !found.has(c));
        if (missing.length > 0) {
          throw problems.validation(missing.map((c) => ({
            path: '/conditions', code: 'unknown_field',
            message: `${c} is not an active field of ${registerKey}.`,
          })));
        }
      }
    }
  }

  /** LINK-09: refuse unknown (source,event) pairs at save and normalise
   * aliases (register.created = created, returned = rejected) so a saved
   * rule always names an event an emitter really sends. */
  private async validateTriggerEvent(rule: z.infer<typeof ruleSchema>): Promise<void> {
    const trigger = rule.trigger as Record<string, unknown>;
    const kind = String(trigger.kind ?? '');
    const bad = (message: string) => problems.validation([{ path: '/trigger/event', code: 'unknown_event', message }]);
    if (kind === 'engine_event') {
      const source = String(trigger.source ?? '');
      const event = String(trigger.event ?? '');
      const rows = await this.db.tx.$queryRaw<{ c: string | null }[]>(
        Prisma.sql`SELECT automation_event_canonical(${source}::text, ${event}::text) AS c`);
      const canonical = rows[0]?.c ?? canonicalEvent(source, event);
      if (!canonical) throw bad(`${source}/${event} is not in the event registry.`);
      trigger.event = canonical;
    } else if (kind === 'record_event') {
      const canonical = canonicalEvent('register', String(trigger.event ?? ''));
      if (!canonical || !(RECORD_EVENTS as readonly string[]).includes(canonical)) {
        throw bad(`${String(trigger.event ?? '')} is not a register record event.`);
      }
      trigger.event = canonical;
      if (canonical === 'field_changed' && !String(trigger.field ?? '')) {
        throw problems.validation([{ path: '/trigger/field', code: 'required', message: 'field_changed needs a field.' }]);
      }
    } else if (kind === 'pmo_event') {
      const event = String(trigger.event ?? '');
      const canonical = canonicalEvent('pmo', event) ?? canonicalEvent('pmo', `pmo.${event}`);
      if (!canonical && !['gate_decided', 'demand_accepted'].includes(event)) {
        throw bad(`${event} is not a PMO event.`);
      }
    } else if (kind === 'state_changed') {
      const to = trigger.to;
      const states = Array.isArray(to) ? to.map(String) : [String(to ?? '')];
      trigger.to = states.map((st) => (st === 'returned' ? 'rejected' : st));
    }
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
      activation_level: z.enum(['off', 'notify_only', 'assist', 'full']).optional(),
      reason,
    }).strict();
    const b = parse(schema, raw);
    const { reason: r, activation_level, ...cfg } = b;
    // AUTO-18: one activation action rides this existing door (routes are
    // shrink-only): the level sets switches + bus job in one audited,
    // reversible transaction and answers the activation status.
    if (activation_level !== undefined) {
      const out = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
        SELECT admin_automation_activate(${activation_level}::text, ${r}::text) AS j`);
      return out[0]!.j;
    }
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
    const bus = (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_event_bus_json(50) AS j`))[0]!.j;
    // 12734: the unified queue contract rides this existing door (routes
    // are shrink-only, engines guard 10): channel/outcome counts on the
    // one outbox beside the event-bus state.
    return { ...(bus as Record<string, unknown>), queue: await this.queueContract() };
  }

  /** POST /settings/automation-flows/event-bus/{seq}/replay: re-queue one dead letter, reason, audited, idempotent (4298). */
  async replayEvent(seq: string, raw: unknown) {
    await this.requireAdmin();
    const b = parse(z.object({ reason }).strict(), raw);
    // 12734: a uuid here is a dead/no-listener outbox row id, replayed
    // through queue_replay on this same audited door (routes shrink-only).
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seq)) {
      const r = await this.queueReplay(seq);
      return { status: r.id ? 'replayed' : 'not_found', seq: 0, id: r.id };
    }
    if (!/^[0-9]{1,18}$/.test(seq)) throw problems.validation([{ path: '/seq', code: 'invalid', message: 'The event sequence.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_automation_event_replay(${seq}::bigint, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** Queue contract report (12734): channel/outcome counts on the one outbox. System Admin; reads only. */
  async queueContract() {
    await this.requireAdmin();
    const rows = await this.db.tx.$queryRaw<{ channel: string; status: string; n: bigint }[]>(
      Prisma.sql`SELECT channel, status, count(*) AS n FROM automation_event_outbox GROUP BY channel, status ORDER BY channel, status`);
    return { channels: QUEUE_CHANNELS, outcomes: QUEUE_OUTCOMES, rows: rows.map((r) => ({ ...r, n: Number(r.n) })) };
  }

  /** POST queue replay (12734): re-queue one dead/suppressed outbox row by id through queue_replay. */
  async queueReplay(id: string) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The outbox row id.' }]);
    const rows = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT queue_replay(${id}::uuid)::text AS id`);
    return { id: rows[0]?.id ?? null };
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
    if (rule.conditions && (typeof rule.trigger.register_key !== 'string'
        || JSON.stringify(rule.conditions).includes('subject.'))) {
      // AUTO-01/22: cross-register and subject.* conditions evaluate in SQL,
      // exactly as the claim guard will; never silently zeroed.
      const kept = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT r.id::text AS id FROM register_records r
        WHERE r.id = ANY(${targets.filter((t) => t.target_kind === 'record').map((t) => t.target)}::uuid[])
          AND automation_flow_conditions_match(${id}::uuid, r.id)`);
      const keep = new Set(kept.map((k) => k.id));
      targets = targets.filter((t) => t.target_kind !== 'record' || keep.has(t.target));
    } else if (rule.conditions) {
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
      // AUTO-12 dry run: task actions are listed, never executed here.
      task_actions: rule.actions.filter(
        (a) => a.type === 'task_create' || a.type === 'task_complete'),
    };
  }

  /** GET /settings/automation-flows/{id}/log: the fire log of one rule. System Admin. */
  async log(id: string) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    const j = (await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT automation_flow_log_json(${id}::uuid, 50) AS j`))[0]!.j;
    const skips = await this.db.tx.$queryRaw<{ n: number; rows: unknown }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE reason = 'conditions')::int AS n,
             coalesce(jsonb_agg(jsonb_build_object('period_key', period_key, 'target', target,
               'reason', reason, 'detail', detail, 'at', created_at) ORDER BY created_at DESC), '[]'::jsonb) AS rows
        FROM automation_flow_skips WHERE rule_id = ${id}::uuid`);
    return { ...j, skipped_conditions: skips[0]?.n ?? 0, skips: skips[0]?.rows ?? [] };
  }

  /** AUTO-21: every automation in one list (flows, alert rules, link triggers, recipes when present). */
  async allRules() {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_all_rules_json() AS j`))[0]!.j;
  }

  /** AUTO-21: the unified run log (fires, core runs, skips, outbox) with skipped_conditions. */
  async runLog(limit = 100) {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_run_log_json(${limit}::int) AS j`))[0]!.j;
  }

  /** AUTO-21: retry one failed/skipped occurrence by correlation id (reason, audited in SQL). */
  async retryRun(raw: unknown) {
    await this.requireAdmin();
    const b = parse(z.object({ correlation_id: z.string().trim().min(1).max(400), reason }).strict(), raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT automation_run_retry(${b.correlation_id}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** AUTO-21: convert a legacy alert rule / recipe body to an ordinary flow body (read-only source). */
  async convertLegacy(raw: unknown) {
    await this.requireAdmin();
    const b = parse(z.object({
      kind: z.enum(['alert_rule', 'recipe']),
      row: z.record(z.string(), z.unknown()),
    }).strict(), raw);
    return convertLegacyRule(b.kind, b.row);
  }

  /** AUTO-22: test a rule against one record (match/no-match + actions that would run). */
  async testWithRecord(id: string, raw: unknown) {
    await this.requireAdmin();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    const b = parse(z.object({
      record_id: z.string().regex(/^[0-9a-f-]{36}$/i).nullable().default(null),
      subject: z.record(z.string(), z.unknown()).default({}),
    }).strict(), raw ?? {});
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT automation_test_with_record(${id}::uuid, ${b.record_id}::uuid,
        ${JSON.stringify(b.subject)}::jsonb) AS j`))[0]!.j;
  }

  /** AUTO-13: the six chain packs with live readiness. */
  async chainPacks() {
    await this.requireAdmin();
    const packs = [];
    for (const pack of CHAIN_PACKS) {
      const readiness = (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
        SELECT automation_chain_pack_readiness(${JSON.stringify(pack)}::jsonb) AS j`))[0]!.j;
      packs.push({ ...pack, readiness });
    }
    return { packs };
  }

  private chainPackParams(raw: unknown) {
    const b = parse(z.object({
      pack_id: z.string().min(1).max(80),
      instance_code: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
      source_register: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).nullable().default(null),
      target_register: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).nullable().default(null),
      link_field: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).nullable().default(null),
      enabled_on_apply: z.boolean().default(false),
      reason: reason.optional(),
    }).strict(), raw);
    const pack = chainPackById(b.pack_id);
    if (!pack) {
      throw problems.validation([{ path: '/pack_id', code: 'invalid', message: 'A known chain pack id.' }]);
    }
    return { b, pack, flows: buildChainPackFlows(pack, b) };
  }

  /** AUTO-13 preview on live data: readiness + exactly the flows activation creates; writes nothing. */
  async chainPackPreview(raw: unknown) {
    await this.requireAdmin();
    const { b, pack, flows } = this.chainPackParams(raw);
    const readiness = (await this.db.tx.$queryRaw<{ j: { ready: boolean; missing: unknown[] } }[]>(Prisma.sql`
      SELECT automation_chain_pack_readiness(${JSON.stringify(pack)}::jsonb) AS j`))[0]!.j;
    // AUTO-13 readiness also names a create link that is not declared from
    // the picked target register to the picked source register.
    const missing = [...(readiness.missing ?? [])];
    for (const flow of flows) {
      for (const a of flow.actions as Record<string, unknown>[]) {
        if (a.type !== 'create') continue;
        if (typeof a.register_key !== 'string' || !a.register_key) {
          missing.push({ kind: 'target_register', key: pack.id });
        } else if (typeof a.link_field === 'string' && b.source_register) {
          const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
            SELECT EXISTS (SELECT 1 FROM register_links l
              WHERE l.register_key = ${a.register_key} AND l.field_code = ${a.link_field}
                AND l.target_register = ${b.source_register}) AS ok`);
          if (!rows[0]?.ok) missing.push({ kind: 'link', key: a.link_field });
        }
      }
    }
    return { pack_id: pack.id, readiness: { ...readiness, ready: missing.length === 0, missing }, flows };
  }

  /** AUTO-13 activate/deactivate: create missing flows as ordinary rules,
   * then flip them in one audited SQL door that stores the previous state
   * so deactivation restores it exactly. */
  async chainPackSetActive(raw: unknown, active: boolean) {
    await this.requireAdmin();
    const { b, pack, flows } = this.chainPackParams(raw);
    if (!b.reason) {
      throw problems.validation([{ path: '/reason', code: 'required', message: 'A reason is required.' }]);
    }
    if (active) {
      for (const flow of flows) {
        const existing = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT id::text AS id FROM automation_flows WHERE code = ${flow.code}`);
        if (existing.length === 0) {
          await this.db.tx.$queryRaw(Prisma.sql`
            SELECT admin_automation_flow_save(${JSON.stringify(flow)}::jsonb, ${b.reason}::text,
              ${null}::uuid, ${null}::int) AS j`);
        }
      }
    }
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT automation_chain_pack_set_active(${pack.id}::text,
        ${JSON.stringify(flows.map((f) => f.code))}::jsonb, ${active}::boolean,
        ${b.reason}::text, ${JSON.stringify(pack.required_switches)}::jsonb) AS j`))[0]!.j;
  }

  /**
   * The daily run (jobs.service, automationFlows step): the pending targets of every enabled rule, narrowed by each rule's compiled conditions,
   * fired one by one (the database claims each fire row, so a second run adds nothing), then one PM draft per pm action of a rule that fired.
   * Runs inside the job's transaction (tx); the condition compile reads configuration on the plain client, as the KPI values of alertRules do.
   */
  async runDaily(tx: Tx): Promise<number> {
    // P4: drain due transactional-outbox events first (no-op while the outbox switch is OFF).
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
    let total = Number(drained[0]?.j?.done ?? 0);
    const gov = await tx.$queryRaw<{ j: { total?: number } }[]>`SELECT governance_automation_run() AS j`;
    total += Number(gov[0]?.j?.total ?? 0);
    const byRule = new Map<string, PendingRow[]>();
    for (const p of pending) byRule.set(p.rule_id, [...(byRule.get(p.rule_id) ?? []), p]);
    for (const rows of byRule.values()) {
      const first = rows[0]!;
      let targets = rows;
      if (first.conditions && (typeof first.trigger.register_key !== 'string'
          || JSON.stringify(first.conditions).includes('subject.'))) {
        const kept = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT r.id::text AS id FROM register_records r
          WHERE r.id = ANY(${targets.filter((t) => t.target_kind === 'record').map((t) => t.target)}::uuid[])
            AND automation_flow_conditions_match(${first.rule_id}::uuid, r.id)`);
        const keep = new Set(kept.map((k) => k.id));
        targets = targets.filter((t) => t.target_kind !== 'record' || keep.has(t.target));
      } else if (first.conditions) {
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
        // AUTO-12 (999608): task_create/task_complete of the fired rule.
        const taskRun = await tx.$queryRaw<{ j: { done?: number } }[]>(
          Prisma.sql`SELECT automation_flow_task_actions(${t.rule_id}::uuid, ${t.period_key}::text, ${t.target}::text) AS j`);
        total += Number(taskRun[0]?.j?.done ?? 0);
      }
      if (targets.length > 0) {
        for (const a of first.actions) {
          if (a.type !== 'pm_draft' || typeof a.schedule_id !== 'string') continue;
          const made = (await tx.$queryRaw<{ id: string | null }[]>`SELECT automation_flow_pm_draft(${first.rule_id}::uuid, ${a.schedule_id}::text) AS id`)[0]?.id;
          if (made) total += 1;
        }
      }
    }
    // AUTO-12 (999608): event-trigger fires execute their task actions here.
    const taskDrain = await tx.$queryRaw<{ j: { done?: number } }[]>`SELECT automation_flow_task_actions_drain() AS j`;
    total += Number(taskDrain[0]?.j?.done ?? 0);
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
