import { z } from "zod";
import { externalPartyRefusal } from "../common/ask-contract";
import { aiOperatorLock } from "../common/operator-lock";

/**
 * Ahmed governed AI actions (backend, 2026-12-25): the pure policy layer.
 *
 * The AI itself never executes: can_execute=false stays hard in
 * ai-governance.ts (normalizeGovernance forces it, validateGovernance refuses
 * it, capabilityRefusal refuses the action outright). What the model may
 * produce is exactly one structured Action Proposal of a closed, typed kind
 * from the registry below. A separate ProposalExecutor (ai-actions-executor)
 * is the only thing that ever runs an approved/auto-eligible proposal, as
 * the acting user, through the existing services/doors.
 *
 * execution_mode is per capability, default suggest_only:
 *   off | suggest_only | confirm_to_run | auto_low_risk
 * auto_low_risk is honoured only for low-risk, reversible capabilities that
 * are also on the (default-empty) auto allowlist, inside the daily/hourly
 * caps, with no env lock, no cost-cap breach and no open circuit breaker.
 * Medium capabilities are confirm-only: an auto_low_risk setting on one is
 * clamped to confirm_to_run, never widened.
 */

const AI_ACTION_EXECUTION_MODES = [
  "off",
  "suggest_only",
  "confirm_to_run",
  "auto_low_risk",
] as const;
export type AiActionExecutionMode = (typeof AI_ACTION_EXECUTION_MODES)[number];

type AiActionRisk = "low" | "medium";

const uuid = z.string().uuid();
const shortText = z.string().trim().min(1).max(500);
const longText = z.string().trim().min(1).max(10000);
const registerKey = z.string().min(1).max(80).regex(/^[a-z0-9_.-]+$/);

/** Typed payload schema per capability. Strict: unknown fields refuse. */
const AI_ACTION_PAYLOAD_SCHEMAS = {
  // Low risk, reversible: classification fields on an existing ticket record.
  "ticket.classify": z.object({
    register_key: registerKey.default("issues"),
    record_id: uuid,
    category: shortText,
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    /** Optimistic-concurrency version read with the record (ETag). */
    expected_version: z.number().int().min(0),
  }).strict(),
  // Low risk, reversible: one tag appended to a record's tag list.
  "record.add_tag": z.object({
    register_key: registerKey,
    record_id: uuid,
    tag: z.string().trim().min(1).max(60).regex(/^[^\s,]+$/),
    expected_version: z.number().int().min(0),
  }).strict(),
  // Low risk, reversible: an internal draft text, never sent anywhere.
  "draft.save_internal": z.object({
    title: shortText,
    body: longText,
    register_key: registerKey.optional(),
    record_id: uuid.optional(),
  }).strict(),
  // Low risk, reversible: a reminder for the acting user only.
  "reminder.create_self": z.object({
    title: shortText,
    remind_at: z.string().datetime({ offset: true }),
    note: z.string().trim().max(2000).optional(),
  }).strict(),
  // Medium, confirm-only: a draft task (not started, not assigned out).
  "task.create_draft": z.object({
    title: shortText,
    description: z.string().trim().max(5000).optional(),
    site_id: uuid.optional(),
    due_at: z.string().datetime({ offset: true }).optional(),
  }).strict(),
  // Medium, confirm-only: a draft change-control record (never approved
  // here). Typed register fields only (999695): a free-form data record
  // could smuggle status/state/approved past the top-level hard-deny.
  "change_control.create_draft": z.object({
    title: shortText,
    description: z.string().trim().max(5000).optional(),
    site_id: uuid.optional(),
    change_type: shortText.optional(),
    change_scope: shortText.optional(),
    field_item: shortText.optional(),
    old_value: z.string().trim().max(2000).optional(),
    new_value: z.string().trim().max(2000).optional(),
    reason: z.string().trim().max(2000).optional(),
    affected_task_code: z.string().trim().min(1).max(80).optional(),
  }).strict(),
  // Medium, confirm-only: action items extracted from a meeting, stored as
  // draft decisions on that meeting for a human to settle.
  "meeting.extract_action_items": z.object({
    meeting_id: uuid,
    items: z.array(z.object({
      text: shortText,
      owner_hint: z.string().trim().max(200).optional(),
      due_at: z.string().datetime({ offset: true }).optional(),
    }).strict()).min(1).max(50),
  }).strict(),
  // Medium, confirm-only: an internal notification DRAFT. Sending is a
  // separate human act through the existing notification door; this
  // capability can never send, and never to an external party.
  // Proposal-only (hard): Impact Evaluation of one change_control record.
  // The output is a cited proposal for a human/CCB to settle; it can never
  // be confirmed into execution, auto-run, or write any register/engine.
  "change_control.impact_evaluation": z.object({
    change_record_id: uuid,
    title: shortText,
    summary: longText,
    impact_areas: z.array(z.enum(["scope", "schedule", "cost", "quality", "risk", "resources", "stakeholders"])).min(1).max(7),
    deterministic_inputs: z.array(z.object({
      source: shortText,
      value: z.string().trim().min(1).max(500),
    }).strict()).max(50).optional(),
  }).strict(),
  // Proposal-only (hard): Risk Review of one change_control record, cited
  // from the risks/change_control registers and the deterministic engine.
  "change_control.risk_review": z.object({
    change_record_id: uuid,
    title: shortText,
    summary: longText,
    risk_record_ids: z.array(uuid).max(50).optional(),
    deterministic_inputs: z.array(z.object({
      source: shortText,
      value: z.string().trim().min(1).max(500),
    }).strict()).max(50).optional(),
  }).strict(),
  // Proposal-only (hard): Governance Memo for one change_control record,
  // addressed to the human governance body; never a decision, never sent.
  "change_control.governance_memo": z.object({
    change_record_id: uuid,
    title: shortText,
    body: longText,
    audience: z.enum(["ccb", "steering_committee", "project_board"]).optional(),
    deterministic_inputs: z.array(z.object({
      source: shortText,
      value: z.string().trim().min(1).max(500),
    }).strict()).max(50).optional(),
  }).strict(),
  // Proposal-only (hard): data_gaps review over the complete engine (ten
  // domains, seven rule types). The AI may summarise gaps a person may
  // already read (explicit ai.view + ai_read.data_gaps scope at the
  // service door, row security decides the rows) and propose what to
  // complete first. It can never execute, write a site/task, send a
  // notification or change a rule: a human settles the proposal (HITL).
  // No ceiling on sites, findings or deterministic inputs in a proposal:
  // there is no cap on the number of users, sites or regions.
  "data_gaps.review": z.object({
    region_id: z.number().int().min(1).optional(),
    title: shortText,
    summary: longText,
    gap_kinds: z.array(z.enum(["delivery_scenario_missing", "actual_date_missing"])).min(1).optional(),
    domains: z.array(z.enum(["sites", "task_instances", "register_records", "register_links",
      "document_slots", "document_files", "site_gate_state", "approvals", "users", "assignments"])).min(1).optional(),
    rule_types: z.array(z.enum(["required_missing", "stale", "inconsistent", "orphan_link",
      "expired", "unassigned", "overdue"])).min(1).optional(),
    finding_ids: z.array(uuid).optional(),
    site_ids: z.array(uuid).optional(),
    deterministic_inputs: z.array(z.object({
      source: shortText,
      value: z.string().trim().min(1).max(500),
    }).strict()).optional(),
  }).strict(),
  "notification.send_internal_draft": z.object({
    title: shortText,
    body: longText,
    recipient_user_ids: z.array(uuid).min(1).max(200),
  }).strict(),
} as const;

export type AiActionCapability = keyof typeof AI_ACTION_PAYLOAD_SCHEMAS;
export const AI_ACTION_CAPABILITIES = Object.keys(
  AI_ACTION_PAYLOAD_SCHEMAS,
) as AiActionCapability[];

export interface AiActionRegistryEntry {
  capability: AiActionCapability;
  /** Display name as named in the product/governance catalogue. */
  label: string;
  risk: AiActionRisk;
  reversible: boolean;
  /** Hard: the AI can never execute (HITL); no setting flips this. */
  can_execute: false;
  /** Hard proposal-only: suggest_only is the ceiling -- confirm/auto are
   * clamped/refused at the rules, service, executor and DB layers. */
  proposal_only: boolean;
  /** The capability-registry layer/capability pair (ai-governance.ts) this
   * action rides on; checked with capabilityRegistryRefusal at entry. */
  registry_layer: string;
  registry_capability: string;
  /** Undo window applies only when reversible is true. */
  undo: "compensating" | "none";
}

export const AI_ACTION_REGISTRY: readonly AiActionRegistryEntry[] = [
  { capability: "ticket.classify", label: "ticket.classify", risk: "low", reversible: true, can_execute: false, proposal_only: false, registry_layer: "registers", registry_capability: "issues_review", undo: "compensating" },
  { capability: "record.add_tag", label: "record.add_tag", risk: "low", reversible: true, can_execute: false, proposal_only: false, registry_layer: "registers", registry_capability: "issues_review", undo: "compensating" },
  { capability: "draft.save_internal", label: "draft.save_internal", risk: "low", reversible: true, can_execute: false, proposal_only: false, registry_layer: "project", registry_capability: "project_draft", undo: "compensating" },
  { capability: "reminder.create_self", label: "reminder.create_self", risk: "low", reversible: true, can_execute: false, proposal_only: false, registry_layer: "mobile_connect", registry_capability: "connect_ask", undo: "compensating" },
  { capability: "task.create_draft", label: "task.create_draft", risk: "medium", reversible: true, can_execute: false, proposal_only: false, registry_layer: "project", registry_capability: "project_draft", undo: "compensating" },
  { capability: "change_control.create_draft", label: "change_control.create_draft", risk: "medium", reversible: true, can_execute: false, proposal_only: false, registry_layer: "steering", registry_capability: "change_control_draft", undo: "compensating" },
  // change_control AI review capabilities, by their governance names.
  // Proposal-only hard, can_execute=false hard, citations mandatory at the
  // service door, no direct execution and no parallel engine/table: the
  // proposal rides the existing governed-action store and cites the
  // change_control/risks registers and the deterministic engine outputs.
  { capability: "change_control.impact_evaluation", label: "Impact Evaluation", risk: "medium", reversible: false, can_execute: false, proposal_only: true, registry_layer: "registers", registry_capability: "change_control_review", undo: "none" },
  { capability: "change_control.risk_review", label: "Risk Review", risk: "medium", reversible: false, can_execute: false, proposal_only: true, registry_layer: "registers", registry_capability: "change_control_review", undo: "none" },
  { capability: "change_control.governance_memo", label: "Governance Memo", risk: "medium", reversible: false, can_execute: false, proposal_only: true, registry_layer: "registers", registry_capability: "change_control_review", undo: "none" },
  { capability: "meeting.extract_action_items", label: "meeting.extract_action_items", risk: "medium", reversible: true, can_execute: false, proposal_only: false, registry_layer: "registers", registry_capability: "meetings_review", undo: "compensating" },
  { capability: "data_gaps.review", label: "Data gaps review", risk: "medium", reversible: false, can_execute: false, proposal_only: true, registry_layer: "registers", registry_capability: "data_gaps_review", undo: "none" },
  { capability: "notification.send_internal_draft", label: "notification.send_internal_draft", risk: "medium", reversible: true, can_execute: false, proposal_only: false, registry_layer: "mobile_connect", registry_capability: "connect_ask", undo: "compensating" },
] as const;

export const aiActionEntry = (capability: string): AiActionRegistryEntry | null =>
  AI_ACTION_REGISTRY.find((e) => e.capability === capability) ?? null;

/** The hard proposal-only capabilities (change_control Impact Evaluation,
 * Risk Review, Governance Memo): suggest_only ceiling, citations required,
 * confirm/auto/execute refused at every layer. */
export const AI_ACTION_PROPOSAL_ONLY: readonly AiActionCapability[] =
  AI_ACTION_REGISTRY.filter((e) => e.proposal_only).map((e) => e.capability);

/**
 * Hard-deny list. Any proposal whose capability, target register or payload
 * touches one of these is refused with 403 and an immutable audit row,
 * whatever the settings say. This is code, not configuration: no setting,
 * env var or role can widen it.
 */
const AI_ACTION_HARD_DENY = {
  /** Register keys that are finance/procurement/contracts surfaces. */
  registers: [
    "procurement", "financial_advances", "invoices", "contracts",
    "purchase_orders", "work_orders", "ipc", "payments", "finance",
  ],
  /** Capability-name fragments that are never AI actions. */
  capability_fragments: [
    "baseline", "reschedule", "approve", "approval", "steering",
    "what_if", "whatif", "finance", "procurement", "contract",
    "purchase_order", "work_order", "ipc", "invoice", "payment",
    "role", "user_admin", "authority", "support_access", "updater",
    "delete", "bulk", "export", "external_send", "send_external",
  ],
  /** Payload keys that would smuggle a denied effect into a typed payload. */
  payload_keys: [
    "baseline_id", "approved", "approval", "steering_decision",
    "what_if_apply", "po_id", "wo_id", "ipc_id", "invoice_id",
    "financial_advance_id", "three_way_match", "role_id", "user_id_admin",
    "authority", "support_access", "updater", "delete", "bulk",
    "export", "external_recipients", "guest", "contractor_team_leader",
    "status", "state",
  ],
} as const;

export interface HardDenyHit { reason: string }

/** Null = allowed to proceed to the mode checks; a hit = 403 + audit. */
export function aiActionHardDeny(input: {
  capability: string;
  payload?: Record<string, unknown> | null;
  roles?: readonly string[] | null;
  guest?: boolean;
}): HardDenyHit | null {
  // External parties never reach governed actions: Guest and
  // CONTRACTOR_TEAM_LEADER (and contractor/vendor/supplier) are hard-denied.
  if (input.guest) return { reason: "external guest accounts may not use AI governed actions" };
  const external = externalPartyRefusal({ roles: input.roles ?? [] });
  if (external) return { reason: external };
  const cap = input.capability.toLowerCase();
  // The one registered draft capability whose name contains a denied
  // fragment ("contract" inside change_control) is allowed by exact name;
  // every other fragment hit is denied.
  if (!aiActionEntry(cap)) {
    for (const frag of AI_ACTION_HARD_DENY.capability_fragments) {
      if (cap.includes(frag)) {
        return { reason: `AI governed actions hard-deny capability ${input.capability} (${frag})` };
      }
    }
    return { reason: `AI governed action capability ${input.capability} is not in the action registry` };
  }
  const payload = input.payload ?? {};
  const reg = typeof payload.register_key === "string" ? payload.register_key.toLowerCase() : null;
  if (reg && (AI_ACTION_HARD_DENY.registers as readonly string[]).includes(reg)) {
    return { reason: `AI governed actions hard-deny register ${reg} (finance/procurement/contracts)` };
  }
  for (const key of Object.keys(payload)) {
    if ((AI_ACTION_HARD_DENY.payload_keys as readonly string[]).includes(key.toLowerCase())) {
      return { reason: `AI governed actions hard-deny payload field ${key}` };
    }
  }
  return null;
}

/** Settings (Settings Key Matrix keys ai.actions.*). Shipped defaults: off. */
export interface AiActionsSettings {
  enabled: boolean;
  modes: Partial<Record<AiActionCapability, AiActionExecutionMode>>;
  auto_allowlist: AiActionCapability[];
  max_auto_per_day: number;
  max_auto_per_user_hour: number;
  /** Daily auto caps the governance screen edits (caps.per_user_daily /
   * caps.per_project_daily); global_daily is max_auto_per_day. Enforced by
   * the executor claim counters, not merely displayed. */
  caps_per_user_daily: number;
  caps_per_project_daily: number;
  proposal_ttl_hours: number;
  undo_window_minutes: number;
}

const AI_ACTIONS_SETTINGS_DEFAULTS: AiActionsSettings = {
  enabled: false,
  modes: {},
  auto_allowlist: [],
  max_auto_per_day: 50,
  max_auto_per_user_hour: 10,
  caps_per_user_daily: 20,
  caps_per_project_daily: 100,
  proposal_ttl_hours: 24,
  undo_window_minutes: 60,
};

const intIn = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Normalise the raw ai.actions.* values (registry defaults last). Unknown
 * capabilities/modes are dropped fail-closed; the allowlist can only ever
 * name low-risk reversible capabilities. */
export function normalizeAiActionsSettings(raw: Record<string, unknown> | null | undefined): AiActionsSettings {
  const r = raw ?? {};
  const modesRaw = (r.modes && typeof r.modes === "object" ? r.modes : {}) as Record<string, unknown>;
  const modes: AiActionsSettings["modes"] = {};
  for (const cap of AI_ACTION_CAPABILITIES) {
    const m = modesRaw[cap];
    if (typeof m === "string" && (AI_ACTION_EXECUTION_MODES as readonly string[]).includes(m)) {
      modes[cap] = m as AiActionExecutionMode;
    }
  }
  const allowRaw = Array.isArray(r.auto_allowlist) ? r.auto_allowlist : [];
  const auto_allowlist = allowRaw.filter((c): c is AiActionCapability => {
    const e = typeof c === "string" ? aiActionEntry(c) : null;
    return !!e && e.risk === "low" && e.reversible && !e.proposal_only;
  });
  return {
    enabled: r.enabled === true,
    modes,
    auto_allowlist: [...new Set(auto_allowlist)],
    max_auto_per_day: intIn(r.max_auto_per_day, AI_ACTIONS_SETTINGS_DEFAULTS.max_auto_per_day, 0, 100000),
    max_auto_per_user_hour: intIn(r.max_auto_per_user_hour, AI_ACTIONS_SETTINGS_DEFAULTS.max_auto_per_user_hour, 0, 10000),
    caps_per_user_daily: intIn(r.caps_per_user_daily, AI_ACTIONS_SETTINGS_DEFAULTS.caps_per_user_daily, 0, 100000),
    caps_per_project_daily: intIn(r.caps_per_project_daily, AI_ACTIONS_SETTINGS_DEFAULTS.caps_per_project_daily, 0, 100000),
    proposal_ttl_hours: intIn(r.proposal_ttl_hours, 24, 1, 168),
    undo_window_minutes: intIn(r.undo_window_minutes, 60, 0, 10080),
  };
}

/**
 * Operator lock (registry key ai.actions.operator_lock, 9999999): restricted
 * forces every capability to suggest_only; the daily cost cap and the
 * circuit breaker likewise stop auto and fall back to suggest_only. The
 * stored registry value is refreshed into common/operator-lock by
 * OpsLimitsService; the operator environment values remain a narrowing-only
 * override installed at bootstrap. The lock can only narrow, never widen.
 */
export interface AiActionsEnvLock {
  restricted: boolean;
  cost_cap_per_day: number | null;
  circuit_open: boolean;
}

export function aiActionsEnvLock(env?: NodeJS.ProcessEnv): AiActionsEnvLock {
  // An explicit env object is honoured for tests and the standalone
  // evaluation path; production callers pass nothing and read the registry
  // value merged with the narrowing-only operator override.
  if (env) {
    const cap = Number(env.AI_ACTIONS_COST_CAP_PER_DAY);
    return {
      restricted: (env.AI_ACTIONS_ENV_LOCK ?? "").trim().toLowerCase() === "restricted",
      cost_cap_per_day: Number.isFinite(cap) && cap >= 0 && env.AI_ACTIONS_COST_CAP_PER_DAY ? cap : null,
      circuit_open: (env.AI_ACTIONS_CIRCUIT_BREAKER ?? "").trim().toLowerCase() === "open",
    };
  }
  return aiOperatorLock();
}

export interface ModeDecision {
  mode: AiActionExecutionMode;
  /** True only when the executor may run without a human confirm. */
  auto: boolean;
  reason: string;
}

/**
 * Resolve the effective mode of one capability. Order: hard settings off ->
 * per-capability mode (default suggest_only) -> medium clamp -> env lock /
 * cost cap / circuit breaker stop auto -> allowlist + caps gate auto.
 */
export function resolveAiActionMode(input: {
  capability: AiActionCapability;
  settings: AiActionsSettings;
  envLock: AiActionsEnvLock;
  auto_today: number;
  auto_user_hour: number;
  auto_user_day?: number;
  auto_project_day?: number;
  cost_today?: number | null;
}): ModeDecision {
  const entry = aiActionEntry(input.capability)!;
  if (!input.settings.enabled) return { mode: "off", auto: false, reason: "ai.actions.enabled is false" };
  let mode: AiActionExecutionMode = input.settings.modes[input.capability] ?? "suggest_only";
  if (mode === "off") return { mode, auto: false, reason: "capability mode is off" };
  // Proposal-only hard ceiling: confirm/auto settings are clamped to
  // suggest_only, never widened; the proposal is for a human to settle.
  if (entry.proposal_only) {
    return { mode: "suggest_only", auto: false,
      reason: "proposal-only capability (can_execute=false); suggest_only is the ceiling" };
  }
  if (mode === "auto_low_risk" && entry.risk !== "low") {
    mode = "confirm_to_run";
    return { mode, auto: false, reason: "medium capabilities are confirm-only; auto_low_risk clamped" };
  }
  if (mode !== "auto_low_risk") return { mode, auto: false, reason: `mode ${mode}` };
  // auto_low_risk from here: every stop falls back to suggest_only.
  const stop = (reason: string): ModeDecision => ({ mode: "suggest_only", auto: false, reason });
  if (!entry.reversible) return stop("capability is not reversible; auto stopped");
  if (!input.settings.auto_allowlist.includes(input.capability)) return stop("capability is not on the auto allowlist");
  if (input.envLock.restricted) return stop("env lock Restricted (local-only) stops auto");
  if (input.envLock.circuit_open) return stop("circuit breaker open stops auto");
  if (input.envLock.cost_cap_per_day !== null
    && (input.cost_today === null || input.cost_today === undefined
      || input.cost_today >= input.envLock.cost_cap_per_day)) {
    return stop("daily cost cap reached or cost unknown stops auto (fail-closed)");
  }
  if (input.auto_today >= input.settings.max_auto_per_day) return stop("max_auto_per_day reached");
  if (input.auto_user_hour >= input.settings.max_auto_per_user_hour) return stop("max_auto_per_user_hour reached");
  if (input.auto_user_day !== undefined && input.auto_user_day >= input.settings.caps_per_user_daily) {
    return stop("caps.per_user_daily reached");
  }
  if (input.auto_project_day !== undefined && input.auto_project_day >= input.settings.caps_per_project_daily) {
    return stop("caps.per_project_daily reached");
  }
  return { mode: "auto_low_risk", auto: true, reason: "low-risk reversible, allowlisted, inside caps" };
}

/** Parse + validate one structured proposal payload. Throws zod errors. */
export function parseAiActionPayload(capability: AiActionCapability, payload: unknown): Record<string, unknown> {
  return AI_ACTION_PAYLOAD_SCHEMAS[capability].parse(payload) as Record<string, unknown>;
}

export const aiActionProposalBody = z.object({
  capability: z.string().min(1).max(80),
  project_id: uuid,
  payload: z.record(z.string(), z.unknown()),
  /** Client idempotency key for the proposal itself (also honoured via the
   * Idempotency-Key header by the service). */
  client_id: z.string().min(8).max(128),
  instruction: z.string().trim().max(4000).optional(),
  provider: z.enum(["local", "external"]).optional(),
  model: z.string().trim().max(120).optional(),
  /** Sensitivity of the source material; restricted stays local-only. */
  sensitivity: z.enum(["public", "internal", "sensitive", "restricted"]).default("internal"),
  /** Records the model read; shown as citations on the proposal card. */
  citations: z.array(z.object({
    entity: z.string().trim().min(1).max(80),
    id: z.string().trim().min(1).max(120),
    display: z.string().trim().min(1).max(300),
    href: z.string().trim().max(500).regex(/^\//).optional(),
    excerpt: z.string().trim().max(1000).optional(),
  }).strict()).max(50).optional(),
}).strict();

/**
 * Web contract translation (integrated 2026-12-25): the governance screen
 * speaks off|propose|confirm|auto and caps{per_user_daily,global_daily,
 * per_project_daily}; the stored execution modes and keys stay
 * off|suggest_only|confirm_to_run|auto_low_risk and ai.actions.*. The
 * service translates at the door; nothing stored changes name.
 */
export type AiActionUiMode = "off" | "propose" | "confirm" | "auto";

const UI_MODE_OF: Record<AiActionExecutionMode, AiActionUiMode> = {
  off: "off", suggest_only: "propose", confirm_to_run: "confirm", auto_low_risk: "auto",
};
export const aiActionUiMode = (mode: string | null | undefined): AiActionUiMode =>
  UI_MODE_OF[(mode ?? "suggest_only") as AiActionExecutionMode] ?? "propose";

/** Accepts the web names and the stored names; null = not a mode at all. */
export function aiActionModeFromUi(mode: string): AiActionExecutionMode | null {
  if ((AI_ACTION_EXECUTION_MODES as readonly string[]).includes(mode)) {
    return mode as AiActionExecutionMode;
  }
  const hit = (Object.entries(UI_MODE_OF) as [AiActionExecutionMode, AiActionUiMode][])
    .find(([, ui]) => ui === mode);
  return hit ? hit[0] : null;
}

/**
 * PUT /ai/actions/settings body (web shape). Bounds are the governance
 * screen's own; reason is mandatory (settings audit). `capabilities` is
 * echoed back by the screen and ignored: the server catalogue in
 * AI_ACTION_REGISTRY is authoritative and a client can never widen it,
 * enable a hard-denied capability, or put a medium capability on auto.
 */
export const aiActionsSettingsPutBody = z.object({
  enabled: z.boolean(),
  modes: z.record(z.string().min(1).max(80), z.string().min(1).max(40)),
  auto_allowlist: z.array(z.string().min(1).max(80)).max(50),
  caps: z.object({
    per_user_daily: z.number().int().min(1).max(500),
    global_daily: z.number().int().min(1).max(50000),
    per_project_daily: z.number().int().min(1).max(5000),
  }).strict(),
  proposal_ttl_hours: z.number().int().min(1).max(168),
  undo_window_minutes: z.number().int().min(0).max(1440),
  max_auto_per_user_hour: z.number().int().min(0).max(10000).optional(),
  capabilities: z.array(z.unknown()).max(100).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** The web settings shape of the stored settings, catalogue included. */
export function aiActionsSettingsView(settings: AiActionsSettings): Record<string, unknown> {
  const modes: Record<string, AiActionUiMode> = {};
  for (const cap of AI_ACTION_CAPABILITIES) {
    modes[cap] = aiActionUiMode(settings.modes[cap] ?? "suggest_only");
  }
  return {
    enabled: settings.enabled,
    modes,
    auto_allowlist: [...settings.auto_allowlist],
    caps: {
      per_user_daily: settings.caps_per_user_daily,
      global_daily: settings.max_auto_per_day,
      per_project_daily: settings.caps_per_project_daily,
    },
    max_auto_per_user_hour: settings.max_auto_per_user_hour,
    proposal_ttl_hours: settings.proposal_ttl_hours,
    undo_window_minutes: settings.undo_window_minutes,
    capabilities: AI_ACTION_REGISTRY.map((e) => ({
      key: e.capability, label: e.label, risk: e.risk, reversible: e.reversible,
      can_execute: false, proposal_only: e.proposal_only,
    })),
  };
}
