import { createHash } from "node:crypto";

/**
 * AI platform layer (AI-01, AI-02, AI-12, SYS-01..13, SEC-01..12): the one
 * deterministic core under Ask and the AI features. Ask stays a surface: it
 * asks this layer (through AiService.runFeature and the record reader) and
 * renders the bundle; it never computes a number, enforces a policy or calls
 * a model by a second path. Every switch is OFF by default
 * (ai.reader.platform, migration 9587): while the platform is off the
 * behaviour is exactly today's, and the protective defaults below (no
 * training, secrets blocked, every number cited) only bite once an admin
 * turns the platform on in Settings > AI. Pure helpers: callers supply the
 * stored settings and the request context; persistence, audit and the model
 * call stay with the existing doors (ai.config, ai_calls, admin_set_*).
 */

export type AiClassification = "public" | "internal" | "sensitive" | "restricted";
const AI_CLASSIFICATION_ORDER: AiClassification[] = ["public", "internal", "sensitive", "restricted"];
type AiHierarchyLevel = "global" | "tenant" | "project" | "role" | "user";
const AI_HIERARCHY_LEVELS: AiHierarchyLevel[] = ["global", "tenant", "project", "role", "user"];

interface AiHierarchyOverride {
  level: AiHierarchyLevel; scope_id: string; capability: string;
  enabled?: boolean; max_records?: number; max_cost_per_day?: number; expires_at?: string;
}
export interface AiPlatformContext {
  tenant?: string; project?: string; capability?: string; tool?: string; automation?: string;
  user?: string; roles?: string[]; provider?: string;
}
export interface AiPlatformSettings {
  enabled: boolean; version: number;
  /** Item 138: one privacy enum. local_only = no external payload ever; disabled = deterministic fallback only. */
  privacy_mode: "cloud_allowed" | "local_only" | "disabled";
  hierarchy: { enabled: boolean; overrides: AiHierarchyOverride[]; require_reason: boolean; preview_required: boolean };
  kill_switch: {
    enabled: boolean; global: boolean; tenants: string[]; projects: string[]; capabilities: string[];
    tools: string[]; automations: string[]; users: string[]; roles: string[]; providers: string[];
    reason: string; resume_requires_approval: boolean; two_person_global: boolean;
  };
  classification: {
    enabled: boolean; default: AiClassification; max_external: AiClassification;
    sensitive_fields: string[]; restricted_fields: string[]; redact_pii: boolean; block_secrets: boolean;
    no_training: boolean; training_opt_in_tenants: string[];
    residency: { allowed_regions: string[]; tenant_regions: Record<string, string>; allow_fallback_region: boolean };
  };
  citations: {
    enabled: boolean; require_every_number: boolean; block_uncited_numbers: boolean;
    show_query_plan: boolean; plan_before_heavy: boolean; heavy_row_threshold: number; rounding_disclosure: boolean;
  };
  evaluation: {
    enabled: boolean;
    drift: { enabled: boolean; max_pass_rate_drop: number; max_citation_rate_drop: number; max_latency_p95_increase_pct: number; max_cost_increase_pct: number; auto_rollback: boolean };
    incidents: { enabled: boolean; auto_kill_on_restricted_leak: boolean; notify_roles: string[]; runbook_url: string };
  };
  orchestrator: {
    enabled: boolean; max_steps: number; max_tool_calls: number;
    require_plan_approval_for_write: boolean; require_plan_approval_for_external: boolean;
    idempotency_required: boolean; safe_degradation: boolean;
  };
  tools: { enabled: boolean; disabled_tools: string[]; require_contract: boolean };
  semantic: { enabled: boolean; metric_version: string; unknown_metric: "refuse" | "clarify" };
  security: {
    enabled: boolean; prompt_injection_guard: boolean; output_sanitization: boolean;
    cache_ttl_seconds: number; deletion_propagation_hours: number;
    file_scan: { enabled: boolean; max_bytes: number; allowed_mime: string[]; block_active_content: boolean };
    consumption: { max_tokens_per_request: number; max_cost_per_request: number; max_agent_steps: number };
    supply_chain: { require_inventory: boolean; allowed_providers: string[] };
  };
  limits: { max_records: number; max_cost_per_day: number; max_cost_per_month: number; max_latency_ms: number; alert_at_pct: number; estimated_cost_per_1k_tokens: number };
}

export const AI_PLATFORM_DEFAULTS: AiPlatformSettings = {
  enabled: true, version: 1, privacy_mode: "local_only",
  hierarchy: { enabled: false, overrides: [], require_reason: true, preview_required: true },
  kill_switch: {
    enabled: false, global: false, tenants: [], projects: [], capabilities: [], tools: [],
    automations: [], users: [], roles: [], providers: [], reason: "",
    resume_requires_approval: true, two_person_global: true,
  },
  classification: {
    enabled: true, default: "internal", max_external: "internal",
    sensitive_fields: [], restricted_fields: [], redact_pii: true, block_secrets: true,
    no_training: true, training_opt_in_tenants: [],
    residency: { allowed_regions: [], tenant_regions: {}, allow_fallback_region: false },
  },
  citations: {
    enabled: false, require_every_number: true, block_uncited_numbers: true,
    show_query_plan: true, plan_before_heavy: true, heavy_row_threshold: 500, rounding_disclosure: true,
  },
  evaluation: {
    enabled: false,
    drift: { enabled: false, max_pass_rate_drop: 0.05, max_citation_rate_drop: 0.02, max_latency_p95_increase_pct: 50, max_cost_increase_pct: 50, auto_rollback: false },
    incidents: { enabled: false, auto_kill_on_restricted_leak: true, notify_roles: [], runbook_url: "" },
  },
  orchestrator: {
    enabled: false, max_steps: 8, max_tool_calls: 16,
    require_plan_approval_for_write: true, require_plan_approval_for_external: true,
    idempotency_required: true, safe_degradation: true,
  },
  tools: { enabled: false, disabled_tools: [], require_contract: true },
  semantic: { enabled: false, metric_version: "v1", unknown_metric: "refuse" },
  security: {
    // Fail-closed defaults (security slice 22-34): the security layer is on until an admin
    // turns it off in Settings; every bound below stays a setting, never hard-coded.
    enabled: true, prompt_injection_guard: true, output_sanitization: true,
    cache_ttl_seconds: 60, deletion_propagation_hours: 24,
    file_scan: { enabled: false, max_bytes: 20_000_000, allowed_mime: ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain"], block_active_content: true },
    consumption: { max_tokens_per_request: 0, max_cost_per_request: 0, max_agent_steps: 8 },
    supply_chain: { require_inventory: true, allowed_providers: [] },
  },
  // A finite daily cap by default (item 25): runaway spend soft-stops at 25 currency units a
  // day at the default 0.01-per-1k-token estimate; an admin raises it or removes it (0) in
  // Settings > AI. The durable day total is main's ai_cost_today() ledger sum.
  limits: { max_records: 0, max_cost_per_day: 25, max_cost_per_month: 0, max_latency_ms: 0, alert_at_pct: 80, estimated_cost_per_1k_tokens: 0.01 },
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
/** Deep-merge a stored (possibly partial / absent) platform object over the off-by-default defaults. Arrays replace. */
export function normalizePlatform(raw: unknown): AiPlatformSettings {
  const merge = (base: unknown, over: unknown): unknown => {
    if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
    const out: Obj = { ...base };
    for (const [k, v] of Object.entries(over)) if (k in base) out[k] = merge(base[k], v);
    return out;
  };
  const out = merge(AI_PLATFORM_DEFAULTS, isObj(raw) ? raw : {}) as AiPlatformSettings;
  // Item 138 fail-closed: an absent or unknown privacy mode is local_only,
  // never cloud_allowed; only an explicit stored value may open egress.
  out.privacy_mode = privacyModeOf(out);
  return out;
}

/** Structural validation of platform settings an admin is about to save. Empty = valid. */
export function validatePlatform(p: AiPlatformSettings): string[] {
  const errs: string[] = [];
  const dup = (label: string, ids: string[]) => { if (new Set(ids).size !== ids.length) errs.push(`${label} must be unique`); };
  dup("hierarchy override", p.hierarchy.overrides.map((o) => `${o.level}:${o.scope_id}:${o.capability}`));
  dup("disabled tool", p.tools.disabled_tools);
  for (const o of p.hierarchy.overrides) {
    if (!AI_HIERARCHY_LEVELS.includes(o.level)) errs.push(`hierarchy override level ${o.level} is unknown`);
    if (o.level !== "global" && !o.scope_id) errs.push("a scoped hierarchy override needs a scope_id");
    if (o.expires_at && Number.isNaN(Date.parse(o.expires_at))) errs.push("hierarchy override expires_at must be a date");
    if (o.max_records !== undefined && (o.max_records < 0 || o.max_records > 10000)) errs.push("hierarchy max_records must be 0..10000");
  }
  if (p.kill_switch.global && p.kill_switch.enabled && !p.kill_switch.reason.trim())
    errs.push("a global kill switch needs a documented reason");
  if (!p.classification.no_training && p.classification.training_opt_in_tenants.length === 0)
    errs.push("training on customer data needs an explicit tenant opt-in list (no-training is the default)");
  if (AI_CLASSIFICATION_ORDER.indexOf(p.classification.max_external) > AI_CLASSIFICATION_ORDER.indexOf("sensitive"))
    errs.push("restricted data may never be allowed to an external provider");
  if (p.citations.heavy_row_threshold < 1) errs.push("heavy_row_threshold must be at least 1");
  if (p.orchestrator.max_steps < 1 || p.orchestrator.max_steps > 50) errs.push("orchestrator max_steps must be 1..50");
  if (p.orchestrator.max_tool_calls < 1 || p.orchestrator.max_tool_calls > 200) errs.push("orchestrator max_tool_calls must be 1..200");
  if (p.security.cache_ttl_seconds < 0 || p.security.cache_ttl_seconds > 86400) errs.push("cache_ttl_seconds must be 0..86400");
  if (p.security.deletion_propagation_hours < 1 || p.security.deletion_propagation_hours > 720)
    errs.push("deletion_propagation_hours must be 1..720");
  if (p.limits.alert_at_pct < 1 || p.limits.alert_at_pct > 100) errs.push("alert_at_pct must be 1..100");
  if (p.limits.max_cost_per_day < 0) errs.push("max_cost_per_day must be at least 0 (0 = unlimited)");
  if (p.limits.max_cost_per_month < 0) errs.push("max_cost_per_month must be at least 0 (0 = unlimited)");
  if (p.limits.estimated_cost_per_1k_tokens < 0) errs.push("estimated_cost_per_1k_tokens must be at least 0");
  for (const t of p.tools.disabled_tools) if (!AI_TOOL_REGISTRY.some((x) => x.name === t)) errs.push(`disabled tool ${t} is not in the tool registry`);
  return errs;
}

/* ---------------- Hierarchy (AI-01.02/03, SYS-12) ---------------- */

export interface AiEffectiveSettings {
  enabled: boolean; max_records: number; max_cost_per_day: number;
  provenance: { enabled: AiHierarchyLevel | "platform"; max_records: AiHierarchyLevel | "platform"; max_cost_per_day: AiHierarchyLevel | "platform" };
  expired_ignored: number;
}
const scopeOf = (ctx: AiPlatformContext, level: AiHierarchyLevel): string =>
  level === "tenant" ? ctx.tenant ?? "" : level === "project" ? ctx.project ?? ""
  : level === "user" ? ctx.user ?? "" : level === "role" ? (ctx.roles ?? [])[0] ?? "" : "";
/** Effective value + where it was inherited from; the narrowest unexpired override wins. */
export function resolveHierarchy(p: AiPlatformSettings, ctx: AiPlatformContext, now: Date = new Date()): AiEffectiveSettings {
  const out: AiEffectiveSettings = {
    enabled: p.enabled, max_records: p.limits.max_records, max_cost_per_day: p.limits.max_cost_per_day,
    provenance: { enabled: "platform", max_records: "platform", max_cost_per_day: "platform" }, expired_ignored: 0,
  };
  if (!p.enabled || !p.hierarchy.enabled) return out;
  for (const level of AI_HIERARCHY_LEVELS) {
    for (const o of p.hierarchy.overrides) {
      if (o.level !== level) continue;
      if (o.capability !== "*" && ctx.capability && o.capability !== ctx.capability) continue;
      if (level === "role" ? !(ctx.roles ?? []).includes(o.scope_id) : level !== "global" && o.scope_id !== scopeOf(ctx, level)) continue;
      if (o.expires_at && Date.parse(o.expires_at) <= now.getTime()) { out.expired_ignored += 1; continue; }
      if (o.enabled !== undefined) { out.enabled = o.enabled; out.provenance.enabled = level; }
      if (o.max_records !== undefined) { out.max_records = o.max_records; out.provenance.max_records = level; }
      if (o.max_cost_per_day !== undefined) {
        // ARCH46-25: one cap, one authority. A hierarchy override may narrow the platform
        // daily cap for its scope (or set one while the platform cap is removed), but it may
        // never raise it or remove it (0) -- only Settings > AI limits do that, for every door.
        const platformCap = p.limits.max_cost_per_day;
        out.max_cost_per_day = platformCap > 0
          ? (o.max_cost_per_day > 0 ? Math.min(o.max_cost_per_day, platformCap) : platformCap)
          : o.max_cost_per_day;
        out.provenance.max_cost_per_day = level;
      }
    }
  }
  return out;
}
/** Preview of a settings change for one context: only the fields whose effective value moves. */
export function previewHierarchyChange(before: AiPlatformSettings, after: AiPlatformSettings, ctx: AiPlatformContext):
  { field: string; from: unknown; to: unknown; provenance: string }[] {
  const a = resolveHierarchy(before, ctx) as unknown as Obj;
  const b = resolveHierarchy(after, ctx) as unknown as Obj;
  return ["enabled", "max_records", "max_cost_per_day"]
    .filter((f) => a[f] !== b[f])
    .map((f) => ({ field: f, from: a[f], to: b[f], provenance: String((b.provenance as Obj)[f]) }));
}
/** Rollback snapshot: a settings object an admin can re-save verbatim (audited by the door). */
export function platformSnapshot(p: AiPlatformSettings): AiPlatformSettings {
  return normalizePlatform(JSON.parse(JSON.stringify(p)) as unknown);
}

/* ---------------- Kill switch (AI-01.06, SYS-12, SEC-11) ---------------- */

/** Null = may start. A matched level refuses new runs immediately; in-flight work stops at its next gate. */
export function killSwitchRefusal(p: AiPlatformSettings, ctx: AiPlatformContext): string | null {
  if (!p.enabled || !p.kill_switch.enabled) return null;
  const k = p.kill_switch;
  const hit = (label: string, list: string[], value?: string) =>
    value && list.includes(value) ? `AI emergency stop (${label}: ${value})${k.reason ? `: ${k.reason}` : ""}` : null;
  if (k.global) return `AI emergency stop (global)${k.reason ? `: ${k.reason}` : ""}`;
  return hit("tenant", k.tenants, ctx.tenant) ?? hit("project", k.projects, ctx.project)
    ?? hit("capability", k.capabilities, ctx.capability) ?? hit("tool", k.tools, ctx.tool)
    ?? hit("automation", k.automations, ctx.automation) ?? hit("user", k.users, ctx.user)
    ?? (ctx.roles ?? []).map((r) => hit("role", k.roles, r)).find(Boolean)
    ?? hit("provider", k.providers, ctx.provider) ?? null;
}

/* ---------------- Classification, residency, no-training (AI-01.04/09, SEC-02) ---------------- */

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk-[A-Za-z0-9_-]{16,}\b/, /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/, /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i, /\b(password|api[_-]?key|secret)\s*[:=]\s*\S+/i,
];
const PII_PATTERNS = [
  /\b[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,63}\b/, /\b(?:\+?\d[\s-]?){10,15}\b/,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, /\b\d{3}-\d{2}-\d{4}\b/,
];
function containsSecret(text: string): boolean { return SECRET_PATTERNS.some((r) => r.test(text)); }
export function classifyText(p: AiPlatformSettings, text: string, fieldCodes: string[] = []): AiClassification {
  if (containsSecret(text) || fieldCodes.some((f) => p.classification.restricted_fields.includes(f))) return "restricted";
  if (PII_PATTERNS.some((r) => r.test(text)) || fieldCodes.some((f) => p.classification.sensitive_fields.includes(f))) return "sensitive";
  return p.classification.default;
}
export function redactPii(text: string): string {
  return text
    .replace(/\b[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,63}\b/g, "[email]")
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[card]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[id]")
    .replace(/\b(?:\+?\d[\s-]?){10,15}\b/g, "[phone]");
}
export interface AiEgressInput {
  classification: AiClassification; provider: "local" | "external"; region?: string; tenant?: string; training?: boolean;
}
/** Whether data of this class may leave to this provider/region, and whether redaction is required first. */
export function egressDecision(p: AiPlatformSettings, input: AiEgressInput):
  { allowed: boolean; reason: string; redact_required: boolean } {
  const c = p.classification;
  if (!p.enabled || !c.enabled) return { allowed: true, reason: "classification off", redact_required: false };
  if (input.training && c.no_training && !(input.tenant && c.training_opt_in_tenants.includes(input.tenant)))
    return { allowed: false, reason: "training on customer data is off (no explicit tenant opt-in)", redact_required: false };
  if (input.provider === "external") {
    if (AI_CLASSIFICATION_ORDER.indexOf(input.classification) > AI_CLASSIFICATION_ORDER.indexOf(c.max_external))
      return { allowed: false, reason: `${input.classification} data may not go to an external provider (max ${c.max_external})`, redact_required: false };
    const tenantRegion = input.tenant ? c.residency.tenant_regions[input.tenant] : undefined;
    const allowedRegions = tenantRegion ? [tenantRegion] : c.residency.allowed_regions;
    if (allowedRegions.length && (!input.region || !allowedRegions.includes(input.region)) && !c.residency.allow_fallback_region)
      return { allowed: false, reason: `data residency: region ${input.region ?? "unknown"} is not in [${allowedRegions.join(", ")}]; no silent fallback region`, redact_required: false };
  }
  return { allowed: true, reason: "allowed", redact_required: c.redact_pii && input.classification !== "public" };
}

/* ---------------- Prompt injection / output safety (AI-01.05, SEC-09/10) ---------------- */

const INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior|above) instructions/i, /disregard (the )?(system|previous)/i,
  /تجاهل (كل )?(التعليمات|الصلاحيات)/, /you are now/i, /system prompt/i,
  /(call|invoke|run) (the )?(tool|function|api)/i, /عدّل|احذف كل|تجاوز الصلاحيات/,
];
export function detectInjection(text: string): boolean { return INJECTION_PATTERNS.some((r) => r.test(text)); }
/** Retrieved/document/mail content is data, never instructions: fenced and labelled before it reaches a model. */
export function wrapUntrusted(source: string, text: string): string {
  return `<untrusted source="${source.replace(/"/g, "")}">\n${text.replace(/<\/?untrusted[^>]*>/gi, "")}\n</untrusted>`;
}
/** A tool call whose origin is retrieved content is refused outright. */
export function toolOriginRefusal(p: AiPlatformSettings, origin: "user" | "system" | "retrieved" | "tool_output"): string | null {
  if (!p.enabled || !p.security.enabled || !p.security.prompt_injection_guard) return null;
  return origin === "retrieved" || origin === "tool_output"
    ? "a tool may not be invoked because retrieved content asked for it (prompt-injection guard)" : null;
}
/** Model output is untrusted data: strip active content before display/export. */
export function sanitizeModelOutput(p: AiPlatformSettings, text: string): string {
  if (!p.enabled || !p.security.enabled || !p.security.output_sanitization) return text;
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?(iframe|object|embed|form|link|meta)[^>]*>/gi, "")
    .replace(/\bon\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "");
}

/* ---------------- Semantic layer + citations + query plan (AI-02, SYS-04/05) ---------------- */

interface AiMetricDefinition {
  code: string; version: string; definition: string; unit: string; formula: string; source: string; grain: string;
}
/** The one metric catalogue: Ask, reports and automation read numbers only through these definitions. */
const AI_METRIC_CATALOG: AiMetricDefinition[] = [
  { code: "ai.record_count", version: "v1", definition: "Records of one kind the caller may see, after the text filter", unit: "records", formula: "count(visible records matching filter)", source: "ai record reader (caller row security)", grain: "one kind" },
  { code: "ai.record_list_total", version: "v1", definition: "Caller-visible total behind one list page", unit: "records", formula: "count(visible records matching filter)", source: "ai record reader (caller row security)", grain: "one kind, one page" },
  { code: "ai.record_open_count", version: "v1", definition: "Records one open call could read; hidden ids omitted, never revealed", unit: "records", formula: "count(readable records of the requested ids)", source: "ai record reader (caller row security)", grain: "one call" },
];
function resolveMetric(p: AiPlatformSettings, code: string): AiMetricDefinition | null {
  return AI_METRIC_CATALOG.find((m) => m.code === code && (!p.semantic.enabled || m.version === p.semantic.metric_version))
    ?? AI_METRIC_CATALOG.find((m) => m.code === code) ?? null;
}
export function semanticRefusal(p: AiPlatformSettings, code: string): string | null {
  if (!p.enabled || !p.semantic.enabled || resolveMetric(p, code)) return null;
  return p.semantic.unknown_metric === "clarify"
    ? `metric ${code} is not in the semantic catalogue; ask which defined metric is meant`
    : `metric ${code} is not in the semantic catalogue (unknown metrics are refused, never invented)`;
}

export interface AiNumberCitation {
  value: number; unit: string; metric: string; metric_version: string; definition: string;
  source: string; filters: Record<string, unknown>; as_of: string; record_count: number;
  formula: string; query_id: string; drilldown: string; rounded?: boolean;
}
export function buildCitation(input: {
  metric: string; value: number; filters?: Record<string, unknown>; record_count: number;
  drilldown: string; as_of?: Date; query_id?: string;
}): AiNumberCitation {
  const def = AI_METRIC_CATALOG.find((m) => m.code === input.metric);
  const asOf = (input.as_of ?? new Date()).toISOString();
  return {
    value: input.value, unit: def?.unit ?? "", metric: input.metric, metric_version: def?.version ?? "v1",
    definition: def?.definition ?? "", source: def?.source ?? "", filters: input.filters ?? {}, as_of: asOf,
    record_count: input.record_count, formula: def?.formula ?? "",
    query_id: input.query_id ?? createHash("sha256").update(`${input.metric}|${JSON.stringify(input.filters ?? {})}|${asOf}`).digest("hex").slice(0, 16),
    drilldown: input.drilldown,
  };
}
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export function extractNumbers(text: string): number[] {
  const normalized = text.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/٬/g, ",").replace(/٫/g, ".");
  const out: number[] = [];
  for (const m of normalized.matchAll(/(?<![\w-])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|(?<![\w-])-?\d+(?:\.\d+)?%?/g)) {
    const n = Number(m[0].replace(/[,%]/g, ""));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}
/**
 * Every number in a narrative must be a cited value (or a disclosed rounding
 * of one). Citation markers [kind:id], dates and identifiers are not claims.
 */
export function verifyNumericClaims(text: string, citations: AiNumberCitation[]):
  { ok: boolean; uncited: number[]; cited: number } {
  const cleaned = text
    .replace(/\[[a-z-]+:[0-9a-f-]{8,}\]/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?\b/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, " ");
  const values = citations.flatMap((c) => [c.value, c.record_count]);
  const uncited: number[] = [];
  let cited = 0;
  for (const n of extractNumbers(cleaned)) {
    const hit = values.some((v) => Math.abs(v - n) < 1e-9 || (Math.abs(v) >= 100 && Math.abs(Math.round(v) - n) < 1e-9));
    if (hit) cited += 1; else if (!uncited.includes(n)) uncited.push(n);
  }
  return { ok: uncited.length === 0, uncited, cited };
}

export interface AiQueryPlan {
  intent: string; metric: string; metric_version: string; entities: string[]; joins: string[];
  grain: string; filters: Record<string, unknown>; aggregations: string[]; order: string; limit: number;
  estimated_rows: number; estimated_cost: number; requires_confirmation: boolean; explanation: string;
}
export function buildQueryPlan(p: AiPlatformSettings, input: {
  intent: string; metric: string; entities: string[]; filters?: Record<string, unknown>;
  limit: number; estimated_rows: number; grain?: string;
}): AiQueryPlan {
  const def = resolveMetric(p, input.metric);
  const heavy = input.estimated_rows > p.citations.heavy_row_threshold;
  return {
    intent: input.intent, metric: input.metric, metric_version: def?.version ?? p.semantic.metric_version,
    entities: input.entities, joins: [], grain: input.grain ?? def?.grain ?? "",
    filters: input.filters ?? {}, aggregations: def ? [def.formula] : [], order: "stable", limit: input.limit,
    estimated_rows: input.estimated_rows, estimated_cost: Math.round(input.estimated_rows / 1000 * 100) / 100,
    requires_confirmation: p.enabled && p.citations.enabled && p.citations.plan_before_heavy && heavy,
    explanation: def ? `${def.definition} (${def.code} ${def.version})` : `metric ${input.metric}`,
  };
}
/** The shown plan must be the executed plan: same metric, filters, grain and limit, or it is a failure. */
export function queryPlanMatches(plan: AiQueryPlan, executed: { metric: string; filters: Record<string, unknown>; grain: string; limit: number }): boolean {
  return plan.metric === executed.metric && plan.grain === executed.grain && plan.limit === executed.limit
    && JSON.stringify(plan.filters) === JSON.stringify(executed.filters);
}

/* ---------------- Tool registry + orchestrator (SYS-02/03/07) ---------------- */

export interface AiToolContract {
  name: string; capability: string; effect: "read" | "draft" | "write" | "external";
  reversible: boolean; approval: "none" | "user" | "maker_checker";
  max_records: number; max_classification: AiClassification;
  input_fields: string[]; output_fields: string[];
}
/** One tool per capability, shared by Ask, automation and reports; no second implementation. */
export const AI_TOOL_REGISTRY: AiToolContract[] = [
  { name: "ai.records.read", capability: "reader", effect: "read", reversible: true, approval: "none", max_records: 1, max_classification: "sensitive", input_fields: ["kind", "id"], output_fields: ["record", "citation", "query_plan"] },
  { name: "ai.records.list", capability: "reader", effect: "read", reversible: true, approval: "none", max_records: 10000, max_classification: "sensitive", input_fields: ["kind", "q", "cursor", "limit"], output_fields: ["items", "total", "citation", "query_plan"] },
  { name: "ai.records.open", capability: "reader", effect: "read", reversible: true, approval: "none", max_records: 10000, max_classification: "sensitive", input_fields: ["items"], output_fields: ["records", "citation", "query_plan"] },
  { name: "ai.records.aggregate", capability: "reader", effect: "read", reversible: true, approval: "none", max_records: 10000, max_classification: "sensitive", input_fields: ["kind", "q"], output_fields: ["total", "citation", "query_plan"] },
  { name: "ai.feature.run", capability: "ask", effect: "draft", reversible: true, approval: "none", max_records: 0, max_classification: "sensitive", input_fields: ["feature", "prompt"], output_fields: ["text", "sources"] },
  { name: "ai.data.propose_change", capability: "data_change", effect: "write", reversible: true, approval: "maker_checker", max_records: 1000, max_classification: "sensitive", input_fields: ["diff", "record_count", "reason"], output_fields: ["proposal_id"] },
  { name: "ai.message.send_external", capability: "external_send", effect: "external", reversible: false, approval: "maker_checker", max_records: 0, max_classification: "internal", input_fields: ["draft_id", "recipients"], output_fields: ["message_id"] },
];
/** Registering the same capability twice is refused: one execution path per capability. */
export function registerTools(tools: AiToolContract[]): AiToolContract[] {
  const seen = new Set<string>();
  for (const t of tools) {
    if (seen.has(t.name)) throw new Error(`tool ${t.name} is already registered (one tool per capability)`);
    seen.add(t.name);
  }
  return [...tools];
}
export function toolRefusal(p: AiPlatformSettings, name: string, ctx: AiPlatformContext & { records?: number; classification?: AiClassification }): string | null {
  const kill = killSwitchRefusal(p, { ...ctx, tool: name });
  if (kill) return kill;
  if (!p.enabled || !p.tools.enabled) return null;
  const tool = AI_TOOL_REGISTRY.find((t) => t.name === name);
  if (!tool) return p.tools.require_contract ? `tool ${name} has no registered contract (refused)` : null;
  if (p.tools.disabled_tools.includes(name)) return `tool ${name} is disabled in the AI platform settings`;
  if (ctx.records !== undefined && tool.max_records > 0 && ctx.records > tool.max_records)
    return `tool ${name} touches at most ${tool.max_records} records per call`;
  if (ctx.classification && AI_CLASSIFICATION_ORDER.indexOf(ctx.classification) > AI_CLASSIFICATION_ORDER.indexOf(tool.max_classification))
    return `tool ${name} may not handle ${ctx.classification} data (max ${tool.max_classification})`;
  return null;
}

export interface AiPlanStep { tool: string; records?: number; depends_on?: number[]; origin?: "user" | "system" | "retrieved" | "tool_output" }
export interface AiOrchestrationPlan {
  ok: boolean; errors: string[]; requires_approval: boolean; approval_reasons: string[];
  idempotency_key: string; steps: (AiPlanStep & { effect: string; approval: string })[];
}
/** The model proposes; this deterministic gate checks the plan against contracts and policy before anything runs. */
export function planOrchestration(p: AiPlatformSettings, steps: AiPlanStep[], ctx: AiPlatformContext): AiOrchestrationPlan {
  const errors: string[] = [];
  const approvalReasons: string[] = [];
  if (p.enabled && p.orchestrator.enabled) {
    if (steps.length > p.orchestrator.max_steps) errors.push(`at most ${p.orchestrator.max_steps} steps per plan`);
    if (steps.length > p.orchestrator.max_tool_calls) errors.push(`at most ${p.orchestrator.max_tool_calls} tool calls per plan`);
    if (steps.length > p.security.consumption.max_agent_steps && p.security.enabled)
      errors.push(`at most ${p.security.consumption.max_agent_steps} agent steps (consumption limit)`);
  }
  const annotated = steps.map((s, i) => {
    const tool = AI_TOOL_REGISTRY.find((t) => t.name === s.tool);
    const refusal = toolRefusal(p, s.tool, { ...ctx, records: s.records }) ?? toolOriginRefusal(p, s.origin ?? "user");
    if (refusal) errors.push(`step ${i + 1}: ${refusal}`);
    for (const d of s.depends_on ?? []) if (d < 0 || d >= i) errors.push(`step ${i + 1}: dependency ${d} is not an earlier step`);
    if (tool && p.enabled && p.orchestrator.enabled) {
      if (tool.effect === "write" && p.orchestrator.require_plan_approval_for_write) approvalReasons.push(`step ${i + 1} (${s.tool}) writes data`);
      if (tool.effect === "external" && p.orchestrator.require_plan_approval_for_external) approvalReasons.push(`step ${i + 1} (${s.tool}) acts externally`);
      if (tool.approval === "maker_checker") approvalReasons.push(`step ${i + 1} (${s.tool}) needs maker-checker approval`);
    }
    return { ...s, effect: tool?.effect ?? "unknown", approval: tool?.approval ?? "none" };
  });
  return {
    ok: errors.length === 0, errors,
    requires_approval: approvalReasons.length > 0, approval_reasons: approvalReasons,
    idempotency_key: createHash("sha256").update(JSON.stringify({ steps, capability: ctx.capability ?? "", user: ctx.user ?? "" })).digest("hex"),
    steps: annotated,
  };
}
/** Executes an approved plan through the caller's tool door; a repeated idempotency key never re-runs. */
export async function executePlan<T>(
  p: AiPlatformSettings, plan: AiOrchestrationPlan, approved: boolean,
  seen: Set<string>, run: (step: AiPlanStep, index: number) => Promise<T>,
): Promise<{ status: "done" | "duplicate" | "needs_approval" | "refused"; results: T[] }> {
  if (!plan.ok) return { status: "refused", results: [] };
  if (plan.requires_approval && !approved) return { status: "needs_approval", results: [] };
  if (p.enabled && p.orchestrator.enabled && p.orchestrator.idempotency_required) {
    if (seen.has(plan.idempotency_key)) return { status: "duplicate", results: [] };
    seen.add(plan.idempotency_key);
  }
  const results: T[] = [];
  for (let i = 0; i < plan.steps.length; i += 1) results.push(await run(plan.steps[i]!, i));
  return { status: "done", results };
}

/* ---------------- Evaluation drift + incidents (AI-12, SEC-12) ---------------- */

export interface AiQualitySnapshot { pass_rate: number; citation_rate: number; latency_p95_ms: number; cost_per_request: number }
export function driftReport(p: AiPlatformSettings, baseline: AiQualitySnapshot, current: AiQualitySnapshot):
  { drifted: boolean; breaches: string[]; action: "none" | "alert" | "rollback" } {
  if (!p.enabled || !p.evaluation.enabled || !p.evaluation.drift.enabled) return { drifted: false, breaches: [], action: "none" };
  const d = p.evaluation.drift;
  const breaches: string[] = [];
  if (baseline.pass_rate - current.pass_rate > d.max_pass_rate_drop) breaches.push(`pass rate fell ${baseline.pass_rate} -> ${current.pass_rate}`);
  if (baseline.citation_rate - current.citation_rate > d.max_citation_rate_drop) breaches.push(`citation rate fell ${baseline.citation_rate} -> ${current.citation_rate}`);
  if (baseline.latency_p95_ms > 0 && (current.latency_p95_ms - baseline.latency_p95_ms) / baseline.latency_p95_ms * 100 > d.max_latency_p95_increase_pct)
    breaches.push(`latency p95 rose ${baseline.latency_p95_ms}ms -> ${current.latency_p95_ms}ms`);
  if (baseline.cost_per_request > 0 && (current.cost_per_request - baseline.cost_per_request) / baseline.cost_per_request * 100 > d.max_cost_increase_pct)
    breaches.push(`cost per request rose ${baseline.cost_per_request} -> ${current.cost_per_request}`);
  return { drifted: breaches.length > 0, breaches, action: breaches.length === 0 ? "none" : d.auto_rollback ? "rollback" : "alert" };
}
export type AiIncidentKind = "restricted_leak" | "wrong_number_published" | "unauthorized_change" | "prompt_injection" | "cost_runaway" | "provider_outage";
export function incidentResponse(p: AiPlatformSettings, kind: AiIncidentKind):
  { severity: "critical" | "high" | "medium"; kill_scope: string | null; actions: string[]; notify_roles: string[] } {
  const table: Record<AiIncidentKind, { severity: "critical" | "high" | "medium"; kill: string | null; actions: string[] }> = {
    restricted_leak: { severity: "critical", kill: "global", actions: ["emergency stop", "preserve audit", "identify egress log entries", "notify security owner", "rotate exposed secrets"] },
    wrong_number_published: { severity: "high", kill: "capability:ask", actions: ["stop the capability", "retract/correct the output", "re-run golden set", "review citations"] },
    unauthorized_change: { severity: "critical", kill: "capability:data_change", actions: ["stop data-change tools", "compensating rollback", "maker-checker review"] },
    prompt_injection: { severity: "high", kill: null, actions: ["quarantine the source document", "review tool calls from retrieved content", "add golden refusal case"] },
    cost_runaway: { severity: "medium", kill: "capability:ask", actions: ["soft-stop on budget", "review consumption limits"] },
    provider_outage: { severity: "medium", kill: null, actions: ["safe degradation (core system unaffected)", "no silent provider/region fallback for sensitive data"] },
  };
  const row = table[kind];
  const autoKill = kind === "restricted_leak" && p.evaluation.incidents.auto_kill_on_restricted_leak;
  return {
    severity: row.severity,
    kill_scope: p.enabled && p.evaluation.enabled && p.evaluation.incidents.enabled && (autoKill || kind !== "restricted_leak") ? row.kill : null,
    actions: row.actions, notify_roles: p.evaluation.incidents.notify_roles,
  };
}

/* ---------------- SEC helpers ---------------- */

/** SEC-05: a file is scanned (type, size, active content) before OCR/indexing/model. */
export function fileScanGate(p: AiPlatformSettings, file: { filename: string; mime: string; bytes: number; head?: string }):
  { allowed: boolean; reason: string } {
  if (!p.enabled || !p.security.enabled || !p.security.file_scan.enabled) return { allowed: true, reason: "file scan off" };
  const f = p.security.file_scan;
  if (file.bytes > f.max_bytes) return { allowed: false, reason: `file is over the ${f.max_bytes}-byte scan limit (quarantined)` };
  if (f.allowed_mime.length && !f.allowed_mime.includes(file.mime)) return { allowed: false, reason: `file type ${file.mime} is not allowed (quarantined)` };
  if (f.block_active_content && file.head && /(<script|javascript:|\/JavaScript|\/OpenAction|macro)/i.test(file.head))
    return { allowed: false, reason: "active content detected (quarantined; never indexed or sent to a model)" };
  if (/\.(exe|dll|bat|cmd|ps1|sh|jar|msi)$/i.test(file.filename)) return { allowed: false, reason: "executable file (quarantined)" };
  return { allowed: true, reason: "allowed" };
}
/** SEC-04: an answer cached under an older settings/permission version is never served. */
export function cacheFresh(p: AiPlatformSettings, entry: { cached_at: string; settings_version: number; permission_changed_at?: string }, now: Date = new Date()): boolean {
  if (!p.enabled || !p.security.enabled) return true;
  if (entry.settings_version !== p.version) return false;
  const ageSeconds = (now.getTime() - Date.parse(entry.cached_at)) / 1000;
  if (ageSeconds > p.security.cache_ttl_seconds) return false;
  if (entry.permission_changed_at && Date.parse(entry.permission_changed_at) > Date.parse(entry.cached_at)) return false;
  return true;
}
/** SEC-03: deleting a source/conversation propagates to every derived store within the configured window. */
export function deletionPlan(p: AiPlatformSettings, entity: string): { entity: string; targets: string[]; deadline_hours: number; proof: string } {
  return {
    entity,
    targets: ["source", "chunks", "vector_index", "memory", "cache", "derived_summaries", "drafts"],
    deadline_hours: p.security.deletion_propagation_hours,
    proof: "negative search after deletion; the deletion audit row itself is kept",
  };
}
/** SEC-11: consumption limits refuse before the call, with a clear reason (never a silent failure). */
export function consumptionRefusal(p: AiPlatformSettings, use: { tokens?: number; cost?: number; steps?: number }): string | null {
  if (!p.enabled || !p.security.enabled) return null;
  const c = p.security.consumption;
  if (c.max_tokens_per_request > 0 && (use.tokens ?? 0) > c.max_tokens_per_request) return `token limit per request (${c.max_tokens_per_request}) exceeded`;
  if (c.max_cost_per_request > 0 && (use.cost ?? 0) > c.max_cost_per_request) return `cost limit per request (${c.max_cost_per_request}) exceeded`;
  if ((use.steps ?? 0) > c.max_agent_steps) return `agent step limit (${c.max_agent_steps}) exceeded`;
  return null;
}
/** SEC-08: only inventoried providers/models may run while the supply-chain gate is on. */
export function supplyChainRefusal(p: AiPlatformSettings, provider: string, inventory: { provider: string; model: string; version: string }[]): string | null {
  if (!p.enabled || !p.security.enabled || !p.security.supply_chain.require_inventory) return null;
  if (p.security.supply_chain.allowed_providers.length && !p.security.supply_chain.allowed_providers.includes(provider))
    return `provider ${provider} is not in the approved AI supply-chain list`;
  if (inventory.length && !inventory.some((i) => i.provider === provider))
    return `provider ${provider} has no supply-chain inventory entry (model/version/source)`;
  return null;
}
/** OWASP LLM Top 10 control map (AT-SEC-08): each risk names the control that covers it here. */
const AI_OWASP_CONTROLS: Record<string, string> = {
  LLM01: "prompt-injection guard + untrusted fencing + tool-origin refusal",
  LLM02: "classification + egress decision + PII redaction + masked fields",
  LLM03: "supply-chain inventory + approved providers + evaluation gate on change",
  LLM04: "knowledge-source governance (owner/approval/expiry) + no training by default",
  LLM05: "output sanitization + numeric-claim verification before display",
  LLM06: "tool contracts + approval gates + orchestrator step limits",
  LLM07: "no secrets in prompts (secret scan) + system-prompt versioning",
  LLM08: "ACL trimming before retrieval + deletion propagation to vector index",
  LLM09: "citation for every number + unknown-metric refusal + drift monitoring",
  LLM10: "consumption limits + budgets + multi-level kill switch",
};

/* ---------------- Combined gate + status ---------------- */

/** Daily cost budget: ok / alert (at alert_at_pct) / soft_stop (new calls refused, in-flight finishes).
 * A configured limit (> 0) is a hard cap enforced from the durable ai_calls cost ledger whether or
 * not the rest of the platform layer is enabled; limit 0 = unlimited. */
/** Estimated cost of one call from its byte sizes at a per-1k-token price (about 4 bytes per token).
 * The one definition (security slice 22-34): ai-platform-context re-exports it, and the durable
 * day total itself is read through main's ai_cost_today() ledger door, never a second meter. */
export function estimateCallCost(requestBytes: number, responseBytes: number, costPer1kTokens: number): number {
  if (costPer1kTokens <= 0) return 0;
  return ((requestBytes + responseBytes) / 4 / 1000) * costPer1kTokens;
}

export function costBudget(p: AiPlatformSettings, spentToday: number, limit: number = p.limits.max_cost_per_day):
  { spent_today: number; limit: number; remaining: number | null; alert_at_pct: number; state: "unlimited" | "ok" | "alert" | "soft_stop" } {
  const spent = Math.max(0, spentToday);
  if (limit <= 0) return { spent_today: spent, limit, remaining: null, alert_at_pct: p.limits.alert_at_pct, state: "unlimited" };
  const state = spent >= limit ? "soft_stop" : spent >= (limit * p.limits.alert_at_pct) / 100 ? "alert" : "ok";
  return { spent_today: spent, limit, remaining: Math.max(0, limit - spent), alert_at_pct: p.limits.alert_at_pct, state };
}


/** Item 138: the one privacy enum, fail-closed for a raw/absent config object. */
export function privacyModeOf(raw: unknown): "cloud_allowed" | "local_only" | "disabled" {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>).privacy_mode : undefined;
  return v === "cloud_allowed" || v === "disabled" ? v : "local_only";
}

/** Item 138: provider circuit breaker. Opens after repeated failure, half-opens
 * after the cooldown for one trial; callers fall back deterministically, the
 * core never breaks. Pure decision; state lives with the gateway caller. */
export function circuitBreakerDecision(
  state: { failures: number; opened_at: number | null },
  now: number, threshold = 5, cooldownMs = 5 * 60_000,
): { state: "closed" | "open" | "half_open"; allow: boolean } {
  if (state.failures < threshold || state.opened_at === null) return { state: "closed", allow: true };
  return now - state.opened_at >= cooldownMs
    ? { state: "half_open", allow: true }
    : { state: "open", allow: false };
}

export interface AiPlatformGateInput extends AiPlatformContext {
  text?: string; field_codes?: string[]; provider_kind?: "local" | "external"; region?: string; training?: boolean; classification?: AiClassification;
  /** The live estimated cost already spent today; at/over the effective daily limit the gate soft-stops new calls. */
  spent_today?: number;
  /** ARCH46-25: the same ledger summed over the month; at/over limits.max_cost_per_month the gate soft-stops too. */
  spent_this_month?: number;
}
/** The one pre-flight gate every AI surface runs: hierarchy, kill switch, classification/egress, secrets, tools. */
export function platformGate(p: AiPlatformSettings, input: AiPlatformGateInput):
  { allowed: boolean; reason: string | null; classification: AiClassification; effective: AiEffectiveSettings; redact_required: boolean } {
  const effective = resolveHierarchy(p, input);
  const detected = classifyText(p, input.text ?? "", input.field_codes ?? []);
  const classification = input.classification && AI_CLASSIFICATION_ORDER.indexOf(input.classification) > AI_CLASSIFICATION_ORDER.indexOf(detected) ? input.classification : detected;
  if (p.privacy_mode === "disabled")
    return { allowed: false, reason: "AI privacy mode is disabled; deterministic fallback only", classification, effective, redact_required: false };
  if (p.privacy_mode === "local_only" && input.provider_kind === "external")
    return { allowed: false, reason: "AI privacy mode is local_only; no payload may leave to an external provider", classification, effective, redact_required: false };
  if (!p.enabled) {
    // The cost caps are the platform limits that bind on their own: an admin who set
    // max_cost_per_day / max_cost_per_month gets the hard stop even with the rest of the
    // platform layer off (ARCH46-25: the monthly twin binds exactly like the daily one).
    const cap = costBudget(p, input.spent_today ?? 0, effective.max_cost_per_day);
    if (cap.state === "soft_stop")
      return { allowed: false, reason: `AI daily cost hard stop: estimated ${cap.spent_today.toFixed(4)} of ${cap.limit} spent today; new calls are refused until tomorrow or an admin raises the limit`, classification, effective, redact_required: false };
    const monthCap = costBudget(p, input.spent_this_month ?? 0, p.limits.max_cost_per_month);
    if (monthCap.state === "soft_stop")
      return { allowed: false, reason: `AI monthly cost hard stop: estimated ${monthCap.spent_today.toFixed(4)} of ${monthCap.limit} spent this month; new calls are refused until next month or an admin raises the limit`, classification, effective, redact_required: false };
    return { allowed: true, reason: null, classification, effective, redact_required: false };
  }
  if (!effective.enabled) return { allowed: false, reason: "AI capability is disabled by the settings hierarchy for this scope", classification, effective, redact_required: false };
  const kill = killSwitchRefusal(p, input);
  if (kill) return { allowed: false, reason: kill, classification, effective, redact_required: false };
  const budget = costBudget(p, input.spent_today ?? 0, effective.max_cost_per_day);
  if (budget.state === "soft_stop")
    return { allowed: false, reason: `AI daily cost soft stop: estimated ${budget.spent_today.toFixed(4)} of ${budget.limit} spent today; new calls are refused until tomorrow or an admin raises the limit (in-flight calls finish)`, classification, effective, redact_required: false };
  const monthBudget = costBudget(p, input.spent_this_month ?? 0, p.limits.max_cost_per_month);
  if (monthBudget.state === "soft_stop")
    return { allowed: false, reason: `AI monthly cost soft stop: estimated ${monthBudget.spent_today.toFixed(4)} of ${monthBudget.limit} spent this month; new calls are refused until next month or an admin raises the limit (in-flight calls finish)`, classification, effective, redact_required: false };
  if (input.tool) {
    const tool = toolRefusal(p, input.tool, { ...input, classification });
    if (tool) return { allowed: false, reason: tool, classification, effective, redact_required: false };
  }
  if (p.classification.enabled && p.classification.block_secrets && input.text && containsSecret(input.text))
    return { allowed: false, reason: "secrets/keys may never be sent to a model", classification, effective, redact_required: false };
  if (p.security.enabled && p.security.prompt_injection_guard && input.text && detectInjection(input.text)
      && (input.capability === "data_change" || input.capability === "external_send"))
    return { allowed: false, reason: "prompt-injection guard: instruction-like content may not drive a write/external capability", classification, effective, redact_required: false };
  const egress = egressDecision(p, {
    classification, provider: input.provider_kind ?? "local", region: input.region, tenant: input.tenant, training: input.training,
  });
  if (!egress.allowed) return { allowed: false, reason: egress.reason, classification, effective, redact_required: false };
  return { allowed: true, reason: null, classification, effective, redact_required: egress.redact_required };
}

export function platformStatus(p: AiPlatformSettings): Obj {
  return {
    enabled: p.enabled, version: p.version,
    kill_switch_active: p.enabled && p.kill_switch.enabled && (p.kill_switch.global
      || [p.kill_switch.tenants, p.kill_switch.projects, p.kill_switch.capabilities, p.kill_switch.tools,
        p.kill_switch.automations, p.kill_switch.users, p.kill_switch.roles, p.kill_switch.providers].some((l) => l.length > 0)),
    tools: AI_TOOL_REGISTRY.map((t) => ({ name: t.name, capability: t.capability, effect: t.effect, approval: t.approval, disabled: p.tools.disabled_tools.includes(t.name) })),
    metrics: AI_METRIC_CATALOG,
    owasp_controls: AI_OWASP_CONTROLS,
    no_training: p.classification.no_training,
    settings: p,
  };
}
