import { createHash, randomUUID } from "node:crypto";

/**
 * AI evaluation / governance (ai.config.governance, migration 9937): the genuinely new layer over the
 * existing foundation (local/paid providers, sealed keys, egress lock, DLP redaction and the ai_calls
 * audit already exist and are not duplicated here). Every switch is OFF by default; while a switch is
 * off the behaviour is exactly today's. Pure helpers: the service supplies configuration and rows.
 */

export interface AiGovernance {
  evaluation: { enabled: boolean; min_pass_rate: number; max_cases: number; block_on_fail: boolean };
  registry: { enabled: boolean; require_approved: boolean; approved_models: string[]; blocked_models: string[] };
  versioning: { enabled: boolean; prompt_version: string; agent_version: string };
  analytics: { enabled: boolean; group_by: "feature" | "provider" | "model" | "status" };
  feedback: { enabled: boolean; require_reason_for_negative: boolean; min_rating_count: number };
  observability: { enabled: boolean; sample_rate: number; include_prompt_hash: boolean };
  knowledge: { enabled: boolean; allowed_source_kinds: string[]; blocked_source_kinds: string[]; require_sources: boolean };
  routing: { enabled: boolean; strategy: "configured" | "local_first" | "external_first"; fallback_chain: ("local" | "external")[]; max_attempts: number };
}

export const AI_GOVERNANCE_DEFAULTS: AiGovernance = {
  evaluation: { enabled: false, min_pass_rate: 0.9, max_cases: 20, block_on_fail: false },
  registry: { enabled: false, require_approved: false, approved_models: [], blocked_models: [] },
  versioning: { enabled: false, prompt_version: "v1", agent_version: "v1" },
  analytics: { enabled: false, group_by: "feature" },
  feedback: { enabled: false, require_reason_for_negative: true, min_rating_count: 1 },
  observability: { enabled: false, sample_rate: 1, include_prompt_hash: false },
  knowledge: { enabled: false, allowed_source_kinds: [], blocked_source_kinds: [], require_sources: false },
  routing: { enabled: false, strategy: "configured", fallback_chain: [], max_attempts: 2 },
};

/** Deep-merge a stored (possibly partial / absent) governance object over the off-by-default defaults. */
export function normalizeGovernance(raw: unknown): AiGovernance {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = <T extends object>(key: keyof AiGovernance): T => ({ ...AI_GOVERNANCE_DEFAULTS[key], ...(g[key] ?? {}) }) as T;
  return {
    evaluation: pick("evaluation"), registry: pick("registry"), versioning: pick("versioning"),
    analytics: pick("analytics"), feedback: pick("feedback"), observability: pick("observability"),
    knowledge: pick("knowledge"), routing: pick("routing"),
  };
}

/** Model pattern: exact, or a trailing `*` prefix wildcard (e.g. `llama*`). Case-insensitive. */
export function modelMatches(pattern: string, model: string): boolean {
  const p = pattern.trim().toLowerCase(); const m = model.trim().toLowerCase();
  if (!p || !m) return false;
  return p.endsWith("*") ? m.startsWith(p.slice(0, -1)) : p === m;
}

/** Registry gate. Null = allowed; a string names why the model may not run. Inert while disabled. */
export function registryRefusal(gov: AiGovernance, model: string): string | null {
  if (!gov.registry.enabled) return null;
  if (gov.registry.blocked_models.some((p) => modelMatches(p, model))) return `model ${model} is blocked by the AI model registry`;
  if (gov.registry.require_approved && !gov.registry.approved_models.some((p) => modelMatches(p, model)))
    return `model ${model} is not approved in the AI model registry`;
  return null;
}

/**
 * Routing / fallback order. Legacy behaviour while routing is off: the configured provider first and,
 * while the legacy fallback switch is on, the other provider once. While routing is on, the strategy
 * picks the first provider and the explicit fallback chain (de-duplicated, capped by max_attempts)
 * follows; the external lock is still enforced by the caller per attempt.
 */
export function routingOrder(
  gov: AiGovernance, configured: "local" | "external", legacyFallback: boolean,
): ("local" | "external")[] {
  if (!gov.routing.enabled) return legacyFallback ? [configured, configured === "local" ? "external" : "local"] : [configured];
  const first = gov.routing.strategy === "local_first" ? "local" : gov.routing.strategy === "external_first" ? "external" : configured;
  const order: ("local" | "external")[] = [];
  for (const k of [first, ...gov.routing.fallback_chain]) if (!order.includes(k)) order.push(k);
  return order.slice(0, Math.max(1, Math.min(2, gov.routing.max_attempts)));
}

export interface AiTrace { trace_id: string; prompt_version: string | null; agent_version: string | null; prompt_hash: string | null }

/** Observability + prompt/agent version stamp for one call; null while observability is off or unsampled. */
export function traceFor(gov: AiGovernance, prompt: string, sampleKey: string): AiTrace | null {
  if (!gov.observability.enabled) return null;
  const rate = Math.max(0, Math.min(1, gov.observability.sample_rate));
  if (rate < 1) {
    const bucket = parseInt(createHash("sha256").update(sampleKey).digest("hex").slice(0, 8), 16) / 0xffffffff;
    if (bucket >= rate) return null;
  }
  return {
    trace_id: randomUUID(),
    prompt_version: gov.versioning.enabled ? gov.versioning.prompt_version : null,
    agent_version: gov.versioning.enabled ? gov.versioning.agent_version : null,
    prompt_hash: gov.observability.include_prompt_hash ? createHash("sha256").update(prompt).digest("hex") : null,
  };
}

/** Knowledge governance over the source kinds a feature read. Null = allowed. Inert while disabled. */
export function knowledgeRefusal(gov: AiGovernance, sourceKinds: string[]): string | null {
  if (!gov.knowledge.enabled) return null;
  if (gov.knowledge.require_sources && sourceKinds.length === 0) return "knowledge governance requires at least one source record";
  for (const kind of sourceKinds) {
    if (gov.knowledge.blocked_source_kinds.includes(kind)) return `source kind ${kind} is blocked by knowledge governance`;
    if (gov.knowledge.allowed_source_kinds.length && !gov.knowledge.allowed_source_kinds.includes(kind))
      return `source kind ${kind} is not in the knowledge governance allowlist`;
  }
  return null;
}

export interface AiEvalGate { total: number; passed: number; pass_rate: number; min_pass_rate: number; gate: "pass" | "fail" | "disabled" }

/** Evaluation governance gate over runEvalCases results. */
export function evalGate(gov: AiGovernance, results: { pass: boolean }[]): AiEvalGate {
  const total = results.length; const passed = results.filter((r) => r.pass).length;
  const pass_rate = total ? passed / total : 0;
  return {
    total, passed, pass_rate, min_pass_rate: gov.evaluation.min_pass_rate,
    gate: !gov.evaluation.enabled ? "disabled" : pass_rate >= gov.evaluation.min_pass_rate ? "pass" : "fail",
  };
}

export interface AiUsageRow { feature?: string; provider?: string; model?: string; status?: string; request_bytes?: number; response_bytes?: number }
export interface AiUsageBucket { key: string; calls: number; ok: number; errors: number; success_rate: number; request_bytes: number; response_bytes: number }

/** Usage analytics over ai_calls rows of a day (the audit already exists; this only aggregates it). */
export function usageAnalytics(gov: AiGovernance, rows: AiUsageRow[]): { group_by: string; total: number; buckets: AiUsageBucket[] } {
  const by = gov.analytics.group_by;
  const map = new Map<string, AiUsageBucket>();
  for (const r of rows) {
    const key = String(r[by] ?? "unknown") || "unknown";
    const b = map.get(key) ?? { key, calls: 0, ok: 0, errors: 0, success_rate: 0, request_bytes: 0, response_bytes: 0 };
    b.calls += 1; if (r.status === "ok") b.ok += 1; if (r.status === "error") b.errors += 1;
    b.request_bytes += Number(r.request_bytes ?? 0); b.response_bytes += Number(r.response_bytes ?? 0);
    map.set(key, b);
  }
  const buckets = [...map.values()].sort((a, b) => b.calls - a.calls || a.key.localeCompare(b.key));
  for (const b of buckets) b.success_rate = b.calls ? b.ok / b.calls : 0;
  return { group_by: by, total: rows.length, buckets };
}

export interface AiFeedbackSummary { total: number; up: number; down: number; positive_rate: number | null; enough: boolean }

/** Feedback-loop summary; positive_rate stays null until min_rating_count ratings exist. */
export function feedbackSummary(gov: AiGovernance, rows: { rating: string }[]): AiFeedbackSummary {
  const up = rows.filter((r) => r.rating === "up").length;
  const down = rows.filter((r) => r.rating === "down").length;
  const total = up + down; const enough = total >= Math.max(1, gov.feedback.min_rating_count);
  return { total, up, down, positive_rate: enough && total ? up / total : null, enough };
}
