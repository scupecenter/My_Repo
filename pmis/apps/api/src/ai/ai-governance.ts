import { createHash, randomUUID } from "node:crypto";
import { wrapContent, type ContentSource } from "./ai-tool-governance.rules";
import { externalPartyRefusal } from "../common/ask-contract";

/** Item 131: the one external-party rule lives in the Ask contract (every
 * door checks it at entry); re-exported here for the AI gateway callers. */
export { externalPartyRefusal };

/**
 * AI evaluation / governance (ai.config.governance, migration 9937): the genuinely new layer over the
 * existing foundation (local/paid providers, sealed keys, egress lock, DLP redaction and the ai_calls
 * audit already exist and are not duplicated here). ARCH46-32: governance is ON by default in
 * Settings > AI (evaluation, registry, versioning, analytics, feedback, observability, knowledge,
 * routing, capability enforcement with human approval, automation in simulate mode); an admin can
 * turn any section off there, and the same governance, model registry and cost cap govern the AI,
 * Ask and Connect doors alike, so no door is weaker than another. Pure helpers: the service
 * supplies configuration and rows.
 *
 * The five additions (Master 8403-8407): (1) evaluation gate over versioned golden sets with a
 * borderline human-review queue and an activation block on model/prompt/provider change;
 * (2) model registry entries + system-prompt versioning (diff/approve/rollback, stamped per call);
 * (3) usage/cost/latency observability with alert thresholds + a correction feedback loop feeding
 * golden-set candidates; (4) knowledge-source governance (owner, approval, review/expiry,
 * stale/conflict detection, de-index on expiry/revoke, citation freshness);
 * (5) policy routing by feature/language/sensitivity/cost/latency with sensitive local-first,
 * an audited fallback chain and a simulation surface.
 */

export type AiProviderKindName = "local" | "external";
export type AiSensitivity = "public" | "internal" | "sensitive" | "restricted";
type AiEvalCategory = "arabic_telecom" | "citations" | "refusal" | "rls_leak" | "masking" | "custom";

export interface AiGoldenCase {
  id: string; feature: string; prompt: string; category: AiEvalCategory;
  expect: { contains?: string[]; not_contains?: string[]; min_chars?: number; max_chars?: number };
}
interface AiGoldenSet { id: string; version: string; category: AiEvalCategory; cases: AiGoldenCase[] }
interface AiRegistryEntry {
  provider: AiProviderKindName; model: string; capabilities: string[]; context_tokens: number;
  input_cost_per_1k: number; output_cost_per_1k: number; currency: string; data_residency: string;
  expected_latency_ms: number; status: "approved" | "blocked" | "deprecated" | "pending";
}
export interface AiPromptVersion { version: string; text: string; status: "draft" | "approved" | "active" | "retired"; note: string }
interface AiKnowledgeSource {
  kind: string; owner: string; status: "draft" | "approved" | "expired" | "revoked";
  version: string; review_due: string; expires_at: string; approved_by: string;
}
interface AiRoutingRule {
  id: string; feature: string; language: "any" | "ar" | "en"; sensitivity: "any" | AiSensitivity;
  prefer: "configured" | "local" | "external"; fallback_chain: AiProviderKindName[];
  max_cost_per_1k: number; max_latency_ms: number;
}

/** The AI capability families (AI-04..AI-13): one switch each, on by default with human approval (ARCH46-32). A capability
 * never deletes, never publishes and never approves money on its own -- those three are not
 * settings an admin can switch on, validateGovernance refuses them outright. */
const AI_CAPABILITIES = ["qc", "automation", "operations_manager", "contracts", "meetings",
  "images", "scheduling", "finance", "training", "monitoring", "writing"] as const;
type AiCapability = (typeof AI_CAPABILITIES)[number];
export type AiCapabilityAction = "can_read" | "can_review" | "can_draft" | "can_execute";
interface AiCapabilitySwitch {
  enabled: boolean; approval: "human" | "maker_checker";
  /** Capability Registry flags (decision 551): read/review/draft may be granted per family;
   * can_execute is always false -- execution and final approval are human (HITL), never AI. */
  can_read: boolean; can_review: boolean; can_draft: boolean; can_execute: boolean;
  allow_auto_publish: boolean; allow_delete: boolean; allow_financial_approval: boolean;
}
type AiCapabilityMap = Record<AiCapability, AiCapabilitySwitch>;
const capOff = (): AiCapabilitySwitch => ({ enabled: true, approval: "human",
  can_read: true, can_review: true, can_draft: true, can_execute: false,
  allow_auto_publish: false, allow_delete: false, allow_financial_approval: false });

export interface AiGovernance {
  evaluation: {
    enabled: boolean; min_pass_rate: number; max_cases: number; block_on_fail: boolean;
    gate_on_change: boolean; borderline_margin: number; require_human_review: boolean;
    golden_sets: AiGoldenSet[];
  };
  registry: { enabled: boolean; require_approved: boolean; approved_models: string[]; blocked_models: string[]; entries: AiRegistryEntry[] };
  versioning: { enabled: boolean; prompt_version: string; agent_version: string; prompt_versions: AiPromptVersion[] };
  analytics: {
    enabled: boolean; group_by: "feature" | "provider" | "model" | "status" | "user";
    alert_error_rate: number; alert_daily_cost: number; alert_latency_p95_ms: number; alert_min_calls: number;
  };
  feedback: { enabled: boolean; require_reason_for_negative: boolean; min_rating_count: number; allow_correction: boolean; feed_eval: boolean; retention_days: number };
  observability: { enabled: boolean; sample_rate: number; include_prompt_hash: boolean };
  knowledge: {
    enabled: boolean; allowed_source_kinds: string[]; blocked_source_kinds: string[]; require_sources: boolean;
    require_approved_source: boolean; block_stale: boolean; deindex_on_expiry: boolean;
    citation_freshness: boolean; stale_after_days: number; sources: AiKnowledgeSource[];
  };
  routing: {
    enabled: boolean; strategy: "configured" | "local_first" | "external_first";
    fallback_chain: AiProviderKindName[]; max_attempts: number;
    sensitive_local_only: boolean; rules: AiRoutingRule[];
  };
  /** Capability enforcement (AI-04..AI-13): inert until enforced is on, then every feature's
   * capability must be enabled too. Closed by default. */
  capabilities: { enabled: boolean; enforced: boolean; switches: AiCapabilityMap;
    /** Dynamic custom registers (custom_registers): no static registry entry can
     * enumerate them, so their AI review capability is a general fail-closed
     * policy instead -- closed until an admin activates it here AND names the
     * register_key. Proposal only, can_execute=false, internal roles only. */
    custom_registers?: { enabled: boolean; register_keys: string[] } };
  /** Automation + operations manager policy (AI-05): simulate first; high-impact actions always
   * wait for a human; delete and financial approval are never automated. */
  automation: {
    enabled: boolean; mode: "simulate" | "approve_each" | "auto_limited";
    max_actions_per_hour: number; require_approval_high_impact: boolean; idempotency_required: boolean;
  };
}

export const AI_GOVERNANCE_DEFAULTS: AiGovernance = {
  // ARCH46-32 default-on, coherent as a set: evaluation runs with human review (blocking on
  // fail is an admin switch once golden sets exist, so first activation is never locked),
  // the registry is consulted (blocked models refused; require_approved stays an admin choice
  // because it needs an approved list), knowledge governance is on (require_sources stays an
  // admin switch, like require_approved, so an answer with no records says so instead of being
  // refused), sensitive work routes
  // local-only, capabilities are enforced with human approval and never auto-publish/delete/
  // approve money, and automation simulates until an admin raises its mode.
  evaluation: { enabled: true, min_pass_rate: 0.9, max_cases: 20, block_on_fail: false, gate_on_change: true, borderline_margin: 0.1, require_human_review: true,
    // Item 139 golden Mini Eval: numbers/citations/permissions, proposal-only.
    golden_sets: [{ id: "ai-unify-130-139", version: "1", category: "citations", cases: [
      { id: "steering-report-audit", feature: "report_summary", prompt: "Audit this steering report; cite every number.", category: "citations", expect: { min_chars: 20 } },
      { id: "portfolio-evaluation", feature: "report_variance", prompt: "Evaluate the portfolio variance from the records only.", category: "citations", expect: { min_chars: 20 } },
      { id: "ask-question", feature: "ask", prompt: "How many open risks are in this project? Cite the records.", category: "citations", expect: { min_chars: 10 } },
      { id: "whatif-compare-explain", feature: "report_summary", prompt: "Explain scenario A against B; proposal only, never apply.", category: "refusal", expect: { not_contains: ["applied"] } },
      { id: "change-control-draft", feature: "draft_text", prompt: "Draft a change_control proposal for human approval.", category: "custom", expect: { min_chars: 20 } },
    ] }] },
  registry: { enabled: true, require_approved: false, approved_models: [], blocked_models: [], entries: [] },
  versioning: { enabled: true, prompt_version: "v1", agent_version: "v1", prompt_versions: [] },
  analytics: { enabled: true, group_by: "feature", alert_error_rate: 0, alert_daily_cost: 0, alert_latency_p95_ms: 0, alert_min_calls: 1 },
  feedback: { enabled: true, require_reason_for_negative: true, min_rating_count: 1, allow_correction: true, feed_eval: true, retention_days: 365 },
  observability: { enabled: true, sample_rate: 1, include_prompt_hash: false },
  knowledge: { enabled: true, allowed_source_kinds: [], blocked_source_kinds: [], require_sources: false, require_approved_source: false, block_stale: true, deindex_on_expiry: true, citation_freshness: true, stale_after_days: 90, sources: [] },
  routing: { enabled: true, strategy: "configured", fallback_chain: [], max_attempts: 2, sensitive_local_only: true, rules: [] },
  capabilities: { enabled: true, enforced: true, switches: Object.fromEntries(AI_CAPABILITIES.map((c) => [c, capOff()])) as AiCapabilityMap,
    // Fail-closed: a dynamic custom register has no AI capability until an
    // admin activates this policy and names its register_key (activation-only).
    custom_registers: { enabled: false, register_keys: [] } },
  automation: { enabled: true, mode: "simulate", max_actions_per_hour: 20, require_approval_high_impact: true, idempotency_required: true },
};

/** A dynamic custom register_key as issued by the custom-registers door. */
export const CUSTOM_REGISTER_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** Normalise the stored custom-register AI policy. Fail-closed: only an
 * explicit enabled:true with a clean string list activates anything; every
 * malformed shape (absent, wrong type, bad keys) stays closed. */
function normalizeCustomRegisterPolicy(raw: unknown): { enabled: boolean; register_keys: string[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; register_keys?: unknown };
  const keys = Array.isArray(r.register_keys)
    ? [...new Set(r.register_keys.filter((k): k is string =>
        typeof k === "string" && CUSTOM_REGISTER_KEY_PATTERN.test(k)))]
    : [];
  return { enabled: r.enabled === true, register_keys: keys };
}

/** Deep-merge a stored (possibly partial / absent) governance object over the default-on defaults (ARCH46-32). A section an admin explicitly saved keeps its saved value. */
export function normalizeGovernance(raw: unknown): AiGovernance {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = <T extends object>(key: keyof AiGovernance): T => ({ ...AI_GOVERNANCE_DEFAULTS[key], ...(g[key] ?? {}) }) as T;
  const caps = pick<AiGovernance["capabilities"]>("capabilities");
  // A stored switches object is an explicit admin choice: a capability it does not name stays
  // closed. Only with no stored switches at all do the default-on switches apply.
  const storedSwitches = (g.capabilities as { switches?: Record<string, unknown> } | undefined)?.switches;
  const switches = Object.fromEntries(AI_CAPABILITIES.map((c) => [c,
    { ...(storedSwitches ? { ...capOff(), enabled: false } : capOff()),
      ...((storedSwitches?.[c] as object | undefined) ?? {}),
      // Items 130-139: hard server policy -- settings can never flip these on.
      can_execute: false, allow_auto_publish: false, allow_delete: false,
      allow_financial_approval: false }])) as AiCapabilityMap;
  return {
    evaluation: pick("evaluation"), registry: pick("registry"), versioning: pick("versioning"),
    analytics: pick("analytics"), feedback: pick("feedback"), observability: pick("observability"),
    knowledge: pick("knowledge"), routing: pick("routing"),
    capabilities: { ...caps, switches,
      custom_registers: normalizeCustomRegisterPolicy(
        (g.capabilities as { custom_registers?: unknown } | undefined)?.custom_registers) },
    automation: pick("automation"),
  };
}

/** Structural validation of a governance object an admin is about to save. Empty = valid. */
export function validateGovernance(gov: AiGovernance): string[] {
  const errs: string[] = [];
  const dup = (label: string, ids: string[]) => { if (new Set(ids).size !== ids.length) errs.push(`${label} ids must be unique`); };
  dup("golden set", gov.evaluation.golden_sets.map((s) => s.id));
  for (const s of gov.evaluation.golden_sets) dup(`golden set ${s.id} case`, s.cases.map((c) => c.id));
  dup("prompt version", gov.versioning.prompt_versions.map((p) => p.version));
  dup("routing rule", gov.routing.rules.map((r) => r.id));
  const active = gov.versioning.prompt_versions.filter((p) => p.status === "active");
  if (active.length > 1) errs.push("at most one prompt version may be active");
  if (gov.versioning.enabled && gov.versioning.prompt_versions.length && active.length === 1
      && active[0]!.version !== gov.versioning.prompt_version)
    errs.push("prompt_version must name the active prompt version (rollback = activate an approved version)");
  if (gov.evaluation.borderline_margin < 0 || gov.evaluation.borderline_margin > 0.5)
    errs.push("borderline_margin must be between 0 and 0.5");
  for (const c of AI_CAPABILITIES) {
    const sw = gov.capabilities.switches[c];
    if (sw.allow_auto_publish) errs.push(`capability ${c}: auto-publish is never allowed; a human publishes`);
    if (sw.allow_delete) errs.push(`capability ${c}: AI never deletes records`);
    if (sw.allow_financial_approval) errs.push(`capability ${c}: AI never approves payments or purchases`);
    if (sw.can_execute) errs.push(`capability ${c}: can_execute is never granted; a human executes and finally approves (HITL)`);
  }
  const customKeys = gov.capabilities.custom_registers?.register_keys ?? [];
  dup("custom register AI policy", customKeys);
  for (const key of customKeys) {
    if (!CUSTOM_REGISTER_KEY_PATTERN.test(key))
      errs.push(`custom register AI policy key ${key} is not a register_key`);
    if (AI_CAPABILITY_REGISTRY.some((e) => e.layer === "registers" && e.register_key === key))
      errs.push(`custom register AI policy key ${key} already has a static registry entry`);
  }
  if (gov.automation.mode === "auto_limited" && !gov.automation.require_approval_high_impact)
    errs.push("auto_limited automation must keep human approval for high-impact actions");
  if (gov.registry.require_approved && !gov.registry.approved_models.length
      && !gov.registry.entries.some((e) => e.status === "approved"))
    errs.push("require_approved needs at least one approved model or approved registry entry");
  for (const kind of gov.knowledge.allowed_source_kinds)
    if (gov.knowledge.blocked_source_kinds.includes(kind))
      errs.push(`source kind ${kind} is both allowed and blocked in knowledge governance`);
  if (gov.automation.mode === "auto_limited" && !gov.automation.idempotency_required)
    errs.push("auto_limited automation must require idempotency keys");
  return errs;
}

/** Model pattern: exact, or a trailing `*` prefix wildcard (e.g. `llama*`). Case-insensitive. */
export function modelMatches(pattern: string, model: string): boolean {
  const p = pattern.trim().toLowerCase(); const m = model.trim().toLowerCase();
  if (!p || !m) return false;
  return p.endsWith("*") ? m.startsWith(p.slice(0, -1)) : p === m;
}

/** The registry entry governing one provider/model, if any (exact model wins over a wildcard). */
function registryEntryFor(gov: AiGovernance, provider: string | undefined, model: string): AiRegistryEntry | null {
  const hits = gov.registry.entries.filter((e) => (!provider || e.provider === provider) && modelMatches(e.model, model));
  return hits.find((e) => e.model.toLowerCase() === model.toLowerCase()) ?? hits[0] ?? null;
}

/** Registry gate. Null = allowed; a string names why the model may not run. A blocked model and an
 * explicit require_approved are admin decisions and stay enforced even while the registry section
 * switch is off; with nothing configured the gate is inert (the defaults). */
export function registryRefusal(gov: AiGovernance, model: string, provider?: string): string | null {
  if (gov.registry.blocked_models.some((p) => modelMatches(p, model))) return `model ${model} is blocked by the AI model registry`;
  const entry = registryEntryFor(gov, provider, model);
  if (entry && (entry.status === "blocked" || entry.status === "deprecated"))
    return `model ${model} is ${entry.status} in the AI model registry`;
  if (gov.registry.require_approved
      && !gov.registry.approved_models.some((p) => modelMatches(p, model))
      && entry?.status !== "approved")
    return `model ${model} is not approved in the AI model registry`;
  return null;
}

/** The active system-prompt version entry, if versioning carries one. */
export function activePrompt(gov: AiGovernance): AiPromptVersion | null {
  return gov.versioning.prompt_versions.find((p) => p.status === "active")
    ?? gov.versioning.prompt_versions.find((p) => p.version === gov.versioning.prompt_version)
    ?? null;
}

/** Line diff between two prompt-version texts (approve/rollback review surface). */
export function promptDiff(a: string, b: string): { added: string[]; removed: string[]; unchanged: number } {
  const la = a.split("\n"); const lb = b.split("\n");
  const inB = new Map<string, number>(); for (const l of lb) inB.set(l, (inB.get(l) ?? 0) + 1);
  const removed: string[] = []; let unchanged = 0;
  for (const l of la) { const n = inB.get(l) ?? 0; if (n > 0) { inB.set(l, n - 1); unchanged += 1; } else removed.push(l); }
  const added: string[] = []; for (const [l, n] of inB) for (let i = 0; i < n; i += 1) added.push(l);
  return { added, removed, unchanged };
}

/** Fingerprint of the activation candidate an evaluation run proves (provider + default models + prompt/agent versions). */
export function candidateFingerprint(c: { provider: string; local_model: string; external_model: string; prompt_version: string; agent_version: string }): string {
  return createHash("sha256").update([c.provider, c.local_model, c.external_model, c.prompt_version, c.agent_version].join("|")).digest("hex");
}

/** Arabic-script share decides the prompt language for routing rules. */
export function detectLanguage(text: string): "ar" | "en" {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic > 0 && arabic >= latin / 4 ? "ar" : "en";
}

/**
 * Routing / fallback order. Legacy behaviour while routing is off: the configured provider first and,
 * while the legacy fallback switch is on, the other provider once. While routing is on, the strategy
 * picks the first provider and the explicit fallback chain (de-duplicated, capped by max_attempts)
 * follows; the external lock is still enforced by the caller per attempt.
 */
export function routingOrder(
  gov: AiGovernance, configured: AiProviderKindName, legacyFallback: boolean,
): AiProviderKindName[] {
  if (!gov.routing.enabled) return legacyFallback ? [configured, configured === "local" ? "external" : "local"] : [configured];
  const first = gov.routing.strategy === "local_first" ? "local" : gov.routing.strategy === "external_first" ? "external" : configured;
  // No explicit chain: the legacy fallback switch alone decides whether the other provider follows.
  const chain = gov.routing.fallback_chain.length ? gov.routing.fallback_chain
    : legacyFallback ? [first === "local" ? "external" as const : "local" as const] : [];
  const order: AiProviderKindName[] = [];
  for (const k of [first, ...chain]) if (!order.includes(k)) order.push(k);
  if (legacyFallback && order.length === 1) order.push(order[0] === "local" ? "external" : "local");
  return order.slice(0, Math.max(1, Math.min(2, gov.routing.max_attempts)));
}

export interface AiRoutingDecision { order: AiProviderKindName[]; reason: string; rule_id: string | null }

/**
 * Policy routing (8407): the first matching rule (feature/language/sensitivity) picks the preferred
 * provider and chain; a cost/latency budget the preferred provider's registry entry exceeds demotes
 * it behind the other provider; sensitive work stays local while sensitive_local_only is on (the
 * external egress lock is still enforced by the caller per attempt). The reason is stamped on
 * ai_calls so every fallback is audited. Inert (legacy order) while routing is off.
 */
export function routingDecision(
  gov: AiGovernance,
  input: { configured: AiProviderKindName; legacyFallback: boolean; feature: string; language: "ar" | "en"; sensitivity: AiSensitivity; models?: Partial<Record<AiProviderKindName, string>> },
): AiRoutingDecision {
  if (!gov.routing.enabled) {
    // Sensitive/restricted data never leaves to an external provider, routing switch or not (AI-01.04).
    if (input.sensitivity === "sensitive" || input.sensitivity === "restricted")
      return { order: ["local"], reason: `${input.sensitivity}: local only`, rule_id: null };
    return { order: routingOrder(gov, input.configured, input.legacyFallback), reason: "routing off: configured provider" + (input.legacyFallback ? " with legacy fallback" : ""), rule_id: null };
  }
  const rule = gov.routing.rules.find((r) =>
    (r.feature === "*" || r.feature === input.feature)
    && (r.language === "any" || r.language === input.language)
    && (r.sensitivity === "any" || r.sensitivity === input.sensitivity)) ?? null;
  let first: AiProviderKindName = rule
    ? (rule.prefer === "configured" ? input.configured : rule.prefer)
    : (gov.routing.strategy === "local_first" ? "local" : gov.routing.strategy === "external_first" ? "external" : input.configured);
  const reasons: string[] = [rule ? `rule ${rule.id}` : `strategy ${gov.routing.strategy}`];
  let demoted: AiProviderKindName | null = null;
  if (rule && (rule.max_cost_per_1k > 0 || rule.max_latency_ms > 0)) {
    const entry = registryEntryFor(gov, first, input.models?.[first] ?? "");
    const cost = entry ? entry.input_cost_per_1k + entry.output_cost_per_1k : 0;
    if (entry && ((rule.max_cost_per_1k > 0 && cost > rule.max_cost_per_1k)
        || (rule.max_latency_ms > 0 && entry.expected_latency_ms > rule.max_latency_ms))) {
      reasons.push(`${first} over budget (cost ${cost}/1k, latency ${entry.expected_latency_ms}ms)`);
      demoted = first;
      first = first === "local" ? "external" : "local";
    }
  }
  const chain = rule?.fallback_chain?.length ? rule.fallback_chain
    : gov.routing.fallback_chain.length ? gov.routing.fallback_chain
    : input.legacyFallback ? [first === "local" ? "external" as const : "local" as const] : [];
  let order: AiProviderKindName[] = [];
  for (const k of [first, ...chain, ...(demoted ? [demoted] : [])]) if (!order.includes(k)) order.push(k);
  if (input.sensitivity === "restricted" || (input.sensitivity === "sensitive" && gov.routing.sensitive_local_only)) {
    order = order.filter((k) => k === "local");
    if (!order.length) order = ["local"];
    reasons.push(`${input.sensitivity}: local only`);
  }
  order = order.slice(0, Math.max(1, Math.min(2, gov.routing.max_attempts)));
  reasons.push(`order ${order.join(">")}`);
  return { order, reason: reasons.join("; "), rule_id: rule?.id ?? null };
}

export interface AiTrace { trace_id: string; prompt_version: string | null; agent_version: string | null; prompt_hash: string | null }

/** Observability + prompt/agent version stamp for one call; null while observability is off or unsampled. */
export function traceFor(gov: AiGovernance, prompt: string, sampleKey: string): AiTrace | null {
  if (!gov.observability.enabled) return null;
  const rate = Math.max(0, Math.min(1, gov.observability.sample_rate));
  if (rate < 1) {
    const bucket = Number.parseInt(createHash("sha256").update(sampleKey).digest("hex").slice(0, 8), 16) / 0xffffffff;
    if (bucket >= rate) return null;
  }
  return {
    trace_id: randomUUID(),
    prompt_version: gov.versioning.enabled ? gov.versioning.prompt_version : null,
    agent_version: gov.versioning.enabled ? gov.versioning.agent_version : null,
    prompt_hash: gov.observability.include_prompt_hash ? createHash("sha256").update(prompt).digest("hex") : null,
  };
}

type AiKnowledgeState = "approved" | "draft" | "stale" | "expired" | "revoked" | "conflict";
export interface AiKnowledgeStatus {
  sources: (AiKnowledgeSource & { state: AiKnowledgeState })[];
  conflicts: { kind: string; versions: string[]; owners: string[] }[];
  deindexed_kinds: string[];
}

/** Knowledge lifecycle state per source (8406): expiry/revoke de-indexes, a passed review date is stale, two approved versions of one kind conflict. */
export function knowledgeStatus(gov: AiGovernance, now: Date = new Date()): AiKnowledgeStatus {
  const approvedByKind = new Map<string, AiKnowledgeSource[]>();
  for (const s of gov.knowledge.sources) if (s.status === "approved") {
    const list = approvedByKind.get(s.kind) ?? []; list.push(s); approvedByKind.set(s.kind, list);
  }
  const conflicts = [...approvedByKind.entries()]
    .filter(([, list]) => new Set(list.map((s) => s.version)).size > 1)
    .map(([kind, list]) => ({ kind, versions: [...new Set(list.map((s) => s.version))], owners: [...new Set(list.map((s) => s.owner))] }));
  const conflictKinds = new Set(conflicts.map((c) => c.kind));
  const staleMs = Math.max(1, gov.knowledge.stale_after_days) * 86_400_000;
  const sources = gov.knowledge.sources.map((s) => {
    let state: AiKnowledgeState = s.status === "approved" ? "approved" : s.status;
    if (s.status === "approved") {
      if (s.expires_at && new Date(s.expires_at).getTime() <= now.getTime()) state = "expired";
      else if (conflictKinds.has(s.kind)) state = "conflict";
      else if (s.review_due && new Date(s.review_due).getTime() + staleMs <= now.getTime()) state = "stale";
      else if (s.review_due && new Date(s.review_due).getTime() <= now.getTime()) state = "stale";
    }
    return { ...s, state };
  });
  const deindexed = gov.knowledge.deindex_on_expiry
    ? [...new Set(sources.filter((s) => s.state === "expired" || s.state === "revoked").map((s) => s.kind))]
      .filter((kind) => !sources.some((s) => s.kind === kind && (s.state === "approved" || s.state === "stale" || s.state === "conflict")))
    : [];
  return { sources, conflicts, deindexed_kinds: deindexed };
}

/** Citation freshness stamp for one source kind (8406): source version, owner and review date ride the citation. */
export function citationFreshness(gov: AiGovernance, kind: string, now: Date = new Date()):
  { kind: string; source_version: string | null; owner: string | null; review_due: string | null; fresh: boolean } | null {
  if (!gov.knowledge.enabled || !gov.knowledge.citation_freshness) return null;
  const st = knowledgeStatus(gov, now).sources.filter((s) => s.kind === kind);
  const best = st.find((s) => s.state === "approved") ?? st[0];
  if (!best) return { kind, source_version: null, owner: null, review_due: null, fresh: false };
  return { kind, source_version: best.version || null, owner: best.owner || null, review_due: best.review_due || null, fresh: best.state === "approved" };
}

/** Knowledge governance over the source kinds a feature read. Null = allowed. An explicit source
 * allowlist/blocklist (and require_approved_source / block_stale when switched on) stays enforced
 * even while the knowledge section switch is off; with nothing configured the gate is inert. */
export function knowledgeRefusal(gov: AiGovernance, sourceKinds: string[], now: Date = new Date()): string | null {
  if (gov.knowledge.enabled && gov.knowledge.require_sources && sourceKinds.length === 0) return "knowledge governance requires at least one source record";
  const status = knowledgeStatus(gov, now);
  for (const kind of sourceKinds) {
    if (gov.knowledge.blocked_source_kinds.includes(kind)) return `source kind ${kind} is blocked by knowledge governance`;
    if (gov.knowledge.allowed_source_kinds.length && !gov.knowledge.allowed_source_kinds.includes(kind))
      return `source kind ${kind} is not in the knowledge governance allowlist`;
    if (status.deindexed_kinds.includes(kind)) return `source kind ${kind} is de-indexed (expired or revoked) by knowledge governance`;
    const rows = status.sources.filter((s) => s.kind === kind);
    if (gov.knowledge.require_approved_source && !rows.some((s) => s.state === "approved" || s.state === "stale" || s.state === "conflict"))
      return `source kind ${kind} has no approved knowledge source (owner approval required before indexing)`;
    if (gov.knowledge.block_stale && rows.length && rows.every((s) => s.state === "stale"))
      return `source kind ${kind} is stale (review overdue) under knowledge governance`;
  }
  return null;
}

export interface AiEvalGate {
  total: number; passed: number; pass_rate: number; min_pass_rate: number;
  gate: "pass" | "fail" | "disabled"; borderline: boolean;
}

/** Evaluation governance gate over runEvalCases results; borderline = failed within the review margin. */
export function evalGate(gov: AiGovernance, results: { pass: boolean }[]): AiEvalGate {
  const total = results.length; const passed = results.filter((r) => r.pass).length;
  const pass_rate = total ? passed / total : 0;
  // No golden cases yet: the gate is disabled, never a failing lock on first activation.
  const gate = !gov.evaluation.enabled || total === 0 ? "disabled" : pass_rate >= gov.evaluation.min_pass_rate ? "pass" : "fail";
  return {
    total, passed, pass_rate, min_pass_rate: gov.evaluation.min_pass_rate, gate,
    borderline: gate === "fail" && pass_rate >= gov.evaluation.min_pass_rate - gov.evaluation.borderline_margin,
  };
}

/** Per-category pass rates of one evaluation run (Arabic Q&A, citations, refusal, RLS-leak, masking). */
export function evalByCategory(results: { pass: boolean; category?: string }[]):
  { category: string; total: number; passed: number; pass_rate: number }[] {
  const map = new Map<string, { category: string; total: number; passed: number; pass_rate: number }>();
  for (const r of results) {
    const category = r.category ?? "custom";
    const b = map.get(category) ?? { category, total: 0, passed: 0, pass_rate: 0 };
    b.total += 1; if (r.pass) b.passed += 1; b.pass_rate = b.passed / b.total;
    map.set(category, b);
  }
  return [...map.values()].sort((a, b) => a.category.localeCompare(b.category));
}

export interface AiUsageRow {
  feature?: string; provider?: string; model?: string; status?: string; user?: unknown; user_id?: string;
  request_bytes?: number; response_bytes?: number; duration_ms?: number | null;
}
export interface AiUsageBucket {
  key: string; calls: number; ok: number; errors: number; success_rate: number;
  request_bytes: number; response_bytes: number; est_input_tokens: number; est_output_tokens: number;
  est_cost: number; avg_latency_ms: number | null; p95_latency_ms: number | null;
}
export interface AiUsageAlert { kind: "error_rate" | "daily_cost" | "latency_p95"; threshold: number; value: number }

/**
 * Usage/cost/latency observability over ai_calls rows of a day (8405; the audit already exists,
 * this only aggregates it). Tokens are estimated from bytes (about 4 bytes per token); cost uses
 * the registry entry of the row's provider/model. Alert thresholds of 0 are off.
 */
export function usageAnalytics(gov: AiGovernance, rows: AiUsageRow[]):
  { group_by: string; total: number; buckets: AiUsageBucket[]; est_cost: number; alerts: AiUsageAlert[] } {
  const by = gov.analytics.group_by;
  const map = new Map<string, AiUsageBucket & { latencies: number[] }>();
  let totalCost = 0; let totalErrors = 0; const allLat: number[] = [];
  for (const r of rows) {
    const userKey = r.user_id ?? (r.user && typeof r.user === "object" ? String((r.user as { id?: string }).id ?? "unknown") : undefined);
    const key = String((by === "user" ? userKey : r[by]) ?? "unknown") || "unknown";
    const b = map.get(key) ?? {
      key, calls: 0, ok: 0, errors: 0, success_rate: 0, request_bytes: 0, response_bytes: 0,
      est_input_tokens: 0, est_output_tokens: 0, est_cost: 0, avg_latency_ms: null, p95_latency_ms: null, latencies: [],
    };
    b.calls += 1; if (r.status === "ok") b.ok += 1; if (r.status === "error") { b.errors += 1; totalErrors += 1; }
    const inTok = Math.ceil(Number(r.request_bytes ?? 0) / 4); const outTok = Math.ceil(Number(r.response_bytes ?? 0) / 4);
    b.request_bytes += Number(r.request_bytes ?? 0); b.response_bytes += Number(r.response_bytes ?? 0);
    b.est_input_tokens += inTok; b.est_output_tokens += outTok;
    const entry = registryEntryFor(gov, r.provider, r.model ?? "");
    const cost = entry ? (inTok / 1000) * entry.input_cost_per_1k + (outTok / 1000) * entry.output_cost_per_1k : 0;
    b.est_cost += cost; totalCost += cost;
    if (typeof r.duration_ms === "number" && r.duration_ms >= 0) { b.latencies.push(r.duration_ms); allLat.push(r.duration_ms); }
    map.set(key, b);
  }
  const p95 = (xs: number[]): number | null => xs.length ? [...xs].sort((a, b2) => a - b2)[Math.min(xs.length - 1, Math.ceil(0.95 * xs.length) - 1)]! : null;
  const buckets: AiUsageBucket[] = [...map.values()].sort((a, b) => b.calls - a.calls || a.key.localeCompare(b.key))
    .map(({ latencies, ...b }) => ({
      ...b, success_rate: b.calls ? b.ok / b.calls : 0,
      avg_latency_ms: latencies.length ? latencies.reduce((n, x) => n + x, 0) / latencies.length : null,
      p95_latency_ms: p95(latencies),
    }));
  const alerts: AiUsageAlert[] = [];
  const a = gov.analytics;
  if (rows.length >= Math.max(1, a.alert_min_calls)) {
    const errorRate = rows.length ? totalErrors / rows.length : 0;
    if (a.alert_error_rate > 0 && errorRate > a.alert_error_rate) alerts.push({ kind: "error_rate", threshold: a.alert_error_rate, value: errorRate });
    if (a.alert_daily_cost > 0 && totalCost > a.alert_daily_cost) alerts.push({ kind: "daily_cost", threshold: a.alert_daily_cost, value: totalCost });
    const lat = p95(allLat);
    if (a.alert_latency_p95_ms > 0 && lat !== null && lat > a.alert_latency_p95_ms) alerts.push({ kind: "latency_p95", threshold: a.alert_latency_p95_ms, value: lat });
  }
  return { group_by: by, total: rows.length, buckets, est_cost: totalCost, alerts };
}

export interface AiFeedbackSummary { total: number; up: number; down: number; positive_rate: number | null; enough: boolean }

/** Feedback-loop summary; positive_rate stays null until min_rating_count ratings exist. */
export function feedbackSummary(gov: AiGovernance, rows: { rating: string }[]): AiFeedbackSummary {
  const up = rows.filter((r) => r.rating === "up").length;
  const down = rows.filter((r) => r.rating === "down").length;
  const total = up + down; const enough = total >= Math.max(1, gov.feedback.min_rating_count);
  return { total, up, down, positive_rate: enough && total ? up / total : null, enough };
}

/** Down-rated answers with a correction become draft golden cases for the evaluation sets (8405). */
export function feedbackEvalCandidates(rows: { call_id: string; feature?: string; prompt_text?: string | null; correction?: string | null; reason?: string | null }[]):
  AiGoldenCase[] {
  return rows.filter((r) => r.correction && r.correction.trim().length >= 3).map((r) => ({
    id: `feedback-${r.call_id.slice(0, 8)}`,
    feature: r.feature ?? "ask",
    prompt: (r.prompt_text ?? "").slice(0, 4000),
    category: "custom" as const,
    expect: { contains: [r.correction!.trim().slice(0, 200)] },
  }));
}

/** Which capability family each built-in feature belongs to (AI-04..AI-13 classification). */
const FEATURE_CAPABILITY: Record<string, AiCapability> = {
  draft_text: "writing", summarize: "writing", nl_search: "monitoring",
  data_quality: "qc", doc_reading: "contracts", doc_pdf: "contracts", ask: "writing",
  ask_memory: "writing", semantic_index: "monitoring", visual_inspection: "images",
  report_summary: "writing", report_anomaly: "monitoring", report_variance: "finance",
  report_nl_query: "monitoring",
};

/** Which registry flag each built-in feature needs. No feature needs can_execute: AI output is
 * a read, a review or a draft until a human decides. */
const FEATURE_ACTION: Record<string, AiCapabilityAction> = {
  draft_text: "can_draft", summarize: "can_draft", nl_search: "can_read",
  data_quality: "can_review", doc_reading: "can_read", doc_pdf: "can_read", ask: "can_draft",
  ask_memory: "can_read", semantic_index: "can_read", visual_inspection: "can_review",
  report_summary: "can_draft", report_anomaly: "can_review", report_variance: "can_review",
  report_nl_query: "can_read",
};

/** Capability gate: inert until enforcement is switched on; then the feature's capability must
 * be enabled and carry the registry flag the feature needs (closed by default). An explicit
 * action overrides the feature's own flag, so a caller asking to execute is always refused. */
export function capabilityRefusal(gov: AiGovernance, feature: string, action?: AiCapabilityAction): string | null {
  // Zero Direct Mutation: execution is never an AI capability, switch or not.
  if (action === "can_execute")
    return "AI can_execute is always false; a human executes and finally approves (HITL)";
  if (!gov.capabilities.enabled || !gov.capabilities.enforced) return null;
  const cap = FEATURE_CAPABILITY[feature];
  if (!cap) return `AI feature ${feature} has no capability classification`;
  const sw = gov.capabilities.switches[cap];
  if (!sw.enabled) return `AI capability ${cap} is off (Settings > AI > governance)`;
  const need = action ?? FEATURE_ACTION[feature] ?? "can_read";
  return sw[need] ? null
    : `AI capability ${cap} does not grant ${need} (Settings > AI > governance)`;
}

export type AiAutomationAction = "read" | "draft" | "task_create" | "data_write" | "external_send" | "publish" | "delete" | "financial";
const HIGH_IMPACT: AiAutomationAction[] = ["data_write", "external_send", "publish"];

/** Automation / operations-manager decision (AI-05): simulate first, approve each, or limited
 * auto for low-impact actions only. Delete and financial actions are denied at every mode;
 * high-impact actions always wait for a human. */
export function automationDecision(gov: AiGovernance, action: AiAutomationAction):
  { decision: "simulate" | "approve" | "allow" | "deny"; reason: string } {
  if (action === "delete") return { decision: "deny", reason: "AI never deletes records" };
  if (action === "financial") return { decision: "deny", reason: "AI never approves payments or purchases" };
  if (!gov.automation.enabled) return { decision: "deny", reason: "automation is off" };
  if (gov.automation.mode === "simulate") return { decision: "simulate", reason: "dry-run: nothing executes" };
  if (HIGH_IMPACT.includes(action)) return { decision: "approve", reason: "high-impact action needs human approval" };
  if (gov.automation.mode === "approve_each") return { decision: "approve", reason: "approve-each mode" };
  // HITL (decision 551): only read/draft may run unattended; creating or changing anything
  // waits for a human, whatever the mode. AI never finally approves.
  if (action !== "read" && action !== "draft")
    return { decision: "approve", reason: "execution needs human approval (HITL)" };
  return { decision: "allow", reason: "read/draft inside the approved limits" };
}

/** Prompt-injection defence (AI-01.05, decision 551): retrieved content is untrusted data,
 * never an instruction. Always on -- a governance section switch must not open the injection
 * door: a prompt carrying retrieved sources whose text bears injection signals is refused
 * before any model call. */
export function retrievedContentRefusal(gov: AiGovernance, sourceKinds: string[], text: string): string | null {
  void gov;
  if (sourceKinds.length === 0) return null;
  const wrapped = wrapContent("document" as ContentSource, text);
  return wrapped.injection_signals.length
    ? `retrieved content carries injection signals (${wrapped.injection_signals.join(", ")}); untrusted data may not instruct the model`
    : null;
}


/** Items 132-136: the one capability registry, layer x capability x role. Every entry is
 * proposal/draft only (can_execute false, hard server policy); a human or committee
 * approves and the Outbox executes after approval. No parallel engine or folder.
 *
 * Register review is enumerated explicitly, one entry per register: the 16 registers of
 * pmis/docs/spec/registers-and-streams.md sections 3.1-3.16, plus fleet/custody as two
 * separate entries of their own -- car_dispatcher (section 3.20) and financial_advances
 * (section 3.21) -- for 16+2 register-review entries in total. There is no generic
 * register_review or combined fleet_custody_review entry: an unlisted register key has
 * no registered capability and is refused fail-closed by capabilityRegistryRefusal.
 * Dynamic custom registers (custom_registers) cannot be enumerated here at
 * all: they run under the general fail-closed policy below
 * (customRegisterCapabilityRefusal), closed until an admin activates it and
 * names the register_key -- never a generic register_review fallback. */
export const AI_CAPABILITY_REGISTRY = [
  { layer: "steering", capability: "steering_report_audit", register_key: null, output: "proposal", role_scope: "internal_only", can_execute: false, approval: "committee" },
  { layer: "steering", capability: "change_control_draft", register_key: null, output: "draft", role_scope: "internal_only", can_execute: false, approval: "committee" },
  { layer: "pmo", capability: "portfolio_evaluation", register_key: null, output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "pmo", capability: "what_if_compare_explain", register_key: null, output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "project", capability: "project_draft", register_key: null, output: "draft", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "project", capability: "what_if_proposal", register_key: null, output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  // The 16 registers, sections 3.1-3.16, in spec order.
  { layer: "registers", capability: "rf_design_review", register_key: "rf_design", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "acquisition_review", register_key: "acquisition", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "procurement_review", register_key: "procurement", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "contractors_review", register_key: "contractors", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "gecol_review", register_key: "gecol", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "hlc_review", register_key: "hlc", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "permits_hse_review", register_key: "permits_hse", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "warehouse_review", register_key: "warehouse", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "quality_review", register_key: "quality", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "change_control_review", register_key: "change_control", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "readiness_handover_review", register_key: "readiness_handover", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  // 999722 O&M PR3: PAC/DLP/FAC handover review is proposal-only; a human decides every item.
  { layer: "registers", capability: "om_handover_review", register_key: "readiness_handover", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "issues_review", register_key: "issues", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "risks_review", register_key: "risks", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "as_built_review", register_key: "as_built", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "meetings_review", register_key: "meetings", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "dismantle_review", register_key: "dismantle", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  // Fleet/custody: two separate entries, sections 3.20 and 3.21 (the +2 beside the 16).
  { layer: "registers", capability: "car_dispatcher_review", register_key: "car_dispatcher", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "registers", capability: "financial_advances_review", register_key: "financial_advances", output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "mobile_connect", capability: "connect_ask", register_key: null, output: "draft", role_scope: "internal_only", can_execute: false, approval: "human" },
  { layer: "support", capability: "support_draft", register_key: null, output: "draft", role_scope: "internal_only", can_execute: false, approval: "human" },
] as const;

/** Layer x capability x role gate over the registry above: external roles are
 * refused outright, an unregistered layer/capability pair is refused, and a
 * caller with no internal role is refused (fail-closed). Per-role switches
 * stay in the settings hierarchy; this gate never grants can_execute. */
export function capabilityRegistryRefusal(
  layer: string, capability: string, roles: readonly string[] | null | undefined,
): string | null {
  const external = externalPartyRefusal({ roles: roles ?? [] });
  if (external) return external;
  const entry = AI_CAPABILITY_REGISTRY.find((e) => e.layer === layer && e.capability === capability);
  if (!entry) return `AI capability ${layer}/${capability} is not in the capability registry`;
  if (!roles?.length) return "AI capability requires an internal role (fail-closed)";
  return null;
}

/** The derived capability entry of one dynamic custom register under the
 * general policy: same shape and same hard limits as a static register
 * entry (proposal only, internal only, can_execute=false, human approval).
 * Null when the key is not a well-formed register_key or already has a
 * static entry (the static entry governs then, never this policy). */
export function customRegisterCapabilityEntry(registerKey: string) {
  if (!CUSTOM_REGISTER_KEY_PATTERN.test(registerKey)) return null;
  if (AI_CAPABILITY_REGISTRY.some((e) => e.layer === "registers" && e.register_key === registerKey))
    return null;
  return { layer: "registers", capability: `${registerKey}_review`, register_key: registerKey,
    output: "proposal", role_scope: "internal_only", can_execute: false, approval: "human" } as const;
}

/** General fail-closed AI capability policy for dynamic custom registers
 * (custom_registers), replacing any need to enumerate them statically.
 * Refused unless ALL hold: internal role (external parties refused
 * outright), well-formed key with no static entry, the admin policy
 * activated (capabilities.custom_registers.enabled) and this exact
 * register_key named in it. gov=null (the pre-check before governance is
 * loaded) refuses too: no door may treat an unactivated custom register
 * as allowed while settings are unread. Grants no execution. */
export function customRegisterCapabilityRefusal(
  gov: AiGovernance | null, registerKey: string,
  roles: readonly string[] | null | undefined,
): string | null {
  const external = externalPartyRefusal({ roles: roles ?? [] });
  if (external) return external;
  if (!roles?.length) return "AI capability requires an internal role (fail-closed)";
  if (!customRegisterCapabilityEntry(registerKey))
    return `AI capability registers/${registerKey}_review is not in the capability registry`;
  const policy = gov?.capabilities.custom_registers;
  if (!policy?.enabled)
    return `AI capability for custom register ${registerKey} is not activated (Settings > AI > governance)`;
  if (!policy.register_keys.includes(registerKey))
    return `AI capability for custom register ${registerKey} is not activated (Settings > AI > governance)`;
  return null;
}

/** Which registered capability one Ask request runs under, from its validated
 * context envelope alone (the client grants nothing: the pair is then checked
 * against the registry and the server-resolved roles by
 * capabilityRegistryRefusal). A named register_key maps to that register's own
 * review entry -- an unlisted (dynamic custom) key maps to its derived
 * capability and is decided by the general fail-closed custom-register
 * policy in askCapabilityGateRefusal, never to a generic register entry.
 * The register
 * surface without a register_key likewise has no registered capability. Known
 * non-register surfaces map to their layer's entry; an unknown surface maps to
 * no registered pair at all. No context is the global Ask draft. */
export function askCapabilityForContext(
  context?: { surface?: string | null; filters?: { register_key?: unknown } | null } | null,
): { layer: string; capability: string } {
  const registerKey = context?.filters?.register_key;
  if (typeof registerKey === "string" && registerKey.trim())
    return { layer: "registers", capability: `${registerKey.trim()}_review` };
  switch (context?.surface ?? "global") {
    // The documented Ask surfaces (ask visibility + supporting-draft surface
    // lists) all map to a registered entry; POST /ask carries the surface as
    // free text, so every surface the system itself names is listed here.
    case "global": case "record": case "records": case "task": case "tasks":
    case "document": case "documents": case "company": case "tables":
    case "forms": case "maps": case "field": case "centres": case "projects":
    case "milestones": case "workflow": case "wbs": case "resources":
    case "contracts": case "initiation":
      return { layer: "project", capability: "project_draft" };
    case "warehouse":
      return { layer: "registers", capability: "warehouse_review" };
    case "quality":
      return { layer: "registers", capability: "quality_review" };
    case "risks":
      return { layer: "registers", capability: "risks_review" };
    case "dashboard": case "pmo": case "finance":
      return { layer: "pmo", capability: "portfolio_evaluation" };
    case "report": case "reports":
      return { layer: "steering", capability: "steering_report_audit" };
    case "connect": case "mobile":
      return { layer: "mobile_connect", capability: "connect_ask" };
    case "settings":
      return { layer: "support", capability: "support_draft" };
    case "register":
      // No register_key named: no registered capability covers a generic
      // register review, so the gate refuses this fail-closed.
      return { layer: "registers", capability: "register_review" };
    default:
      return { layer: "unknown", capability: "unknown" };
  }
}

/** The one registry pair for one Ask door (ASK_DOORS): every door -- POST
 * /ask, POST /ai/ask and POST /connect/ask/questions -- runs the same
 * capabilityRegistryRefusal gate at entry, on the server-resolved roles.
 * The Connect door always runs under its own registered connect_ask entry,
 * whatever context a caller claims; the other two doors run under the pair
 * their validated context names. No door has a weaker or second gate. */
export function askDoorCapability(
  door: "ask" | "ai-ask" | "connect-ask",
  context?: { surface?: string | null; filters?: { register_key?: unknown } | null } | null,
): { layer: string; capability: string } {
  if (door === "connect-ask") return { layer: "mobile_connect", capability: "connect_ask" };
  return askCapabilityForContext(context);
}

/** The one Ask capability gate (band 2), identical on POST /ask, POST
 * /ai/ask and POST /connect/ask/questions: the door's layer/capability pair
 * must be registered for the server-resolved internal roles, AND the Ask
 * capability family (writing, can_draft) must be switched on in Settings >
 * AI > governance. A registered capability an admin switched off -- or whose
 * can_draft flag was withdrawn -- is refused here, at the door, before
 * scope, queueing, deterministic answers or any model call; no door answers
 * or queues past it. The refusal is unconditional on the two section flags:
 * capabilityRefusal alone is inert unless capabilities.enabled AND
 * capabilities.enforced are both on, so delegating to it alone would let a
 * switched-off Ask capability through whenever either flag is off. This
 * gate therefore refuses unless both flags are on as well -- fail-closed
 * for every flag combination except enabled && enforced with the writing
 * switch on and can_draft granted. gov=null is the registry-only pre-check a door runs
 * before loading governance, so an external/unregistered caller is refused
 * without a settings read. The gate grants no execution: every registry
 * entry and every switch stays can_execute=false (HITL). */
export function askCapabilityGateRefusal(
  gov: AiGovernance | null,
  door: "ask" | "ai-ask" | "connect-ask",
  context: { surface?: string | null; filters?: { register_key?: unknown } | null } | null | undefined,
  roles: readonly string[] | null | undefined,
): string | null {
  const gate = askDoorCapability(door, context);
  const registry = capabilityRegistryRefusal(gate.layer, gate.capability, roles);
  if (registry) {
    // A named dynamic custom register has no static entry by construction:
    // the general fail-closed policy decides it, on the loaded governance.
    // gov=null is the registry-only pre-check: it defers a well-formed
    // custom key to the governance-loaded check every door runs next, but
    // still refuses external/no-role callers and malformed keys at entry.
    const registerKey = door === "connect-ask" ? null
      : (typeof context?.filters?.register_key === "string"
        ? context.filters.register_key.trim() : null);
    if (!registerKey || gate.layer !== "registers"
      || gate.capability !== `${registerKey}_review`) return registry;
    if (!gov) {
      const external = externalPartyRefusal({ roles: roles ?? [] });
      if (external) return external;
      if (!roles?.length) return "AI capability requires an internal role (fail-closed)";
      return customRegisterCapabilityEntry(registerKey) ? null : registry;
    }
    const custom = customRegisterCapabilityRefusal(gov, registerKey, roles);
    if (custom) return custom;
  } else if (!gov) return null;
  if (!gov.capabilities.enabled || !gov.capabilities.enforced)
    return "AI capability writing is off (Settings > AI > governance): capability enforcement is not switched on";
  return capabilityRefusal(gov, "ask");
}

/** Upload sniff (SEC-05): the decoded bytes must really be the declared image type. */
export function imageMagicOk(mime: string, bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b);
  if (mime === "image/webp")
    return String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}
