/**
 * Item 81 (Master decision 551): AI registry + citations + eval, the enforcement
 * layer over the existing governance (ai-governance.ts: model registry entries,
 * prompt versions, golden sets, feedback, activation gate — none of it rebuilt
 * here). Decision 551 fixes the capability posture once for every AI door:
 * can_read / can_review / can_draft are true, can_execute is false and HITL is
 * mandatory — no setting may relax that, validateRegistry81 refuses it.
 *
 * Pure helpers, no I/O: the service supplies settings, the records the server
 * actually read for one run, and the previous eval run. The whole layer is
 * inert while the settings-engine flag `ai.registry_citations_eval` is OFF
 * (the shipped default), so nothing changes until an admin activates it.
 */

export const AI81_SETTINGS_KEY = "ai.registry_citations_eval";

/** Decision 551 posture: read, review and draft only; execution is a human's. */
export const AI_CAPABILITY_POSTURE = {
  can_read: true,
  can_review: true,
  can_draft: true,
  can_execute: false,
  hitl_required: true,
} as const;
export type AiCapabilityPosture = typeof AI_CAPABILITY_POSTURE;

export type Ai81CitationMode = "reject" | "flag";

export interface Ai81Settings {
  enabled: boolean;
  /** reject: an uncited/fabricated answer never reaches the caller. flag: it
   *  is delivered marked and queued for human review (ai.review_flagged). */
  citation_mode: Ai81CitationMode;
  require_citations: boolean;
  min_citations: number;
  /** A cited record older than this (by its server-side updated_at) is stale. */
  freshness_max_age_days: number;
  block_stale_citations: boolean;
  /** Eval thresholds: overall floor plus per-category floors (0 = inherit). */
  eval_min_pass_rate: number;
  eval_category_min: Record<string, number>;
  /** Pass-rate drop vs the previous run of the same set that is a regression. */
  eval_regression_drop: number;
  /** On regression, recommend rolling back to the last approved prompt/model
   *  (the rollback itself stays an admin action — can_execute is false). */
  rollback_on_regression: boolean;
  /** Days of correction feedback that feed golden-set candidates. */
  feedback_window_days: number;
  posture: { can_read: boolean; can_review: boolean; can_draft: boolean; can_execute: boolean; hitl_required: boolean };
}

export const AI81_DEFAULTS: Ai81Settings = {
  enabled: false,
  citation_mode: "reject",
  require_citations: true,
  min_citations: 1,
  freshness_max_age_days: 90,
  block_stale_citations: false,
  eval_min_pass_rate: 0.9,
  eval_category_min: { citations: 1, refusal: 1, rls_leak: 1, masking: 1, arabic_telecom: 0.85 },
  eval_regression_drop: 0.05,
  rollback_on_regression: true,
  feedback_window_days: 365,
  posture: { ...AI_CAPABILITY_POSTURE },
};

/** Merge a stored (possibly partial/absent) value over the OFF defaults. The
 *  posture is never taken from storage: decision 551 is not a setting. */
export function normalizeRegistry81(raw: unknown): Ai81Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const cats = (r.eval_category_min && typeof r.eval_category_min === "object"
    ? r.eval_category_min : {}) as Record<string, unknown>;
  const evalCategoryMin: Record<string, number> = { ...AI81_DEFAULTS.eval_category_min };
  for (const [k, v] of Object.entries(cats)) {
    if (/^[a-z_]{1,40}$/.test(k) && typeof v === "number") evalCategoryMin[k] = num(v, 0, 0, 1);
  }
  return {
    enabled: bool(r.enabled, false),
    citation_mode: r.citation_mode === "flag" ? "flag" : "reject",
    require_citations: bool(r.require_citations, true),
    min_citations: Math.round(num(r.min_citations, 1, 0, 50)),
    freshness_max_age_days: Math.round(num(r.freshness_max_age_days, 90, 1, 3650)),
    block_stale_citations: bool(r.block_stale_citations, false),
    eval_min_pass_rate: num(r.eval_min_pass_rate, 0.9, 0, 1),
    eval_category_min: evalCategoryMin,
    eval_regression_drop: num(r.eval_regression_drop, 0.05, 0, 1),
    rollback_on_regression: bool(r.rollback_on_regression, true),
    feedback_window_days: Math.round(num(r.feedback_window_days, 365, 7, 3650)),
    posture: { ...AI_CAPABILITY_POSTURE },
  };
}

/** Structural validation of a value an admin is about to save. Empty = valid.
 *  Any attempt to store can_execute=true or hitl_required=false is refused. */
export function validateRegistry81(raw: unknown): string[] {
  const errs: string[] = [];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.posture && typeof r.posture === "object" ? r.posture : {}) as Record<string, unknown>;
  if (p.can_execute === true) errs.push("decision 551: can_execute is always false; AI drafts, a human executes");
  if (p.hitl_required === false) errs.push("decision 551: HITL is mandatory and cannot be switched off");
  if (r.citation_mode !== undefined && r.citation_mode !== "reject" && r.citation_mode !== "flag")
    errs.push("citation_mode must be reject or flag");
  const s = normalizeRegistry81(raw);
  if (s.enabled && s.require_citations && s.min_citations < 1)
    errs.push("require_citations needs min_citations of at least 1");
  return errs;
}

/** One record the server read for a run (the only citable universe). */
export interface Ai81ReadRecord {
  kind: string;
  id: string;
  display?: string;
  /** Server-side last-change instant, when the reader knows it. */
  updated_at?: string | null;
}

export interface Ai81Citation {
  record_id: string;
  kind: string | null;
  display: string | null;
  /** The exact marker as it appears in the answer: [record:<id>]. */
  marker: string;
  verified: boolean;
  fresh: boolean | null;
  age_days: number | null;
  /** Permission-checked origin link (EntityRelatedService door), when mappable. */
  origin_href: string | null;
  open_api: string | null;
}

export interface Ai81Verdict {
  ok: boolean;
  action: "deliver" | "deliver_flagged" | "reject";
  citations: Ai81Citation[];
  /** Machine-readable reasons, never record values. */
  reasons: string[];
}

const CITATION_RE = /\[record:([A-Za-z0-9][A-Za-z0-9_-]{0,63})\]/g;
const NUMBER_RE = /\d/;

/** AI record kind -> EntityRelatedService kind (origin verification door). */
export const AI81_ENTITY_KIND: Record<string, string> = {
  task: "task",
  document: "document",
  company: "company",
  "warehouse-item": "warehouse_item",
};

export function citationMarkers(answer: string): string[] {
  return [...new Set([...answer.matchAll(CITATION_RE)].map((m) => m[1]!))];
}

/** The instruction appended to the prompt while the layer is on. */
export function citationInstruction(): string {
  return "Cite every fact you take from a record with its marker [record:<id>] using the exact id shown for that record. "
    + "Never invent a marker. If no record supports a statement, say so plainly instead of stating it as fact.";
}

/**
 * Server-side citation verification for one answer. A marker is verified only
 * when its id is one of the records the server read for this run; anything
 * else is fabricated. An answer carrying numbers (facts) with fewer verified
 * citations than required is uncited. Fabricated markers and uncited answers
 * are rejected or flagged per settings; stale citations flag (or block when
 * block_stale_citations is on). Pure: freshness ages from updated_at vs now.
 */
export function verifyAnswerCitations(
  settings: Ai81Settings,
  answer: string,
  read: Ai81ReadRecord[],
  now: Date = new Date(),
): Ai81Verdict {
  const byId = new Map(read.map((r) => [r.id, r]));
  const citations: Ai81Citation[] = citationMarkers(answer).map((id) => {
    const rec = byId.get(id);
    const age = rec?.updated_at
      ? Math.max(0, (now.getTime() - new Date(rec.updated_at).getTime()) / 86_400_000)
      : null;
    const entityKind = rec ? AI81_ENTITY_KIND[rec.kind] : undefined;
    return {
      record_id: id,
      kind: rec?.kind ?? null,
      display: rec?.display ?? null,
      marker: `[record:${id}]`,
      verified: !!rec,
      fresh: age === null ? null : age <= settings.freshness_max_age_days,
      age_days: age === null ? null : Math.round(age * 10) / 10,
      origin_href: rec && entityKind ? `/entities/${entityKind}/${id}/related` : null,
      open_api: rec ? `/ai/records/${rec.kind}/${id}` : null,
    };
  });
  const reasons: string[] = [];
  const verified = citations.filter((c) => c.verified);
  if (citations.some((c) => !c.verified)) reasons.push("fabricated_citation");
  if (settings.require_citations && read.length > 0 && verified.length < settings.min_citations
      && (NUMBER_RE.test(answer) || verified.length === 0))
    reasons.push("uncited_answer");
  if (citations.some((c) => c.verified && c.fresh === false)) reasons.push("stale_citation");
  const blocking = reasons.includes("fabricated_citation") || reasons.includes("uncited_answer")
    || (settings.block_stale_citations && reasons.includes("stale_citation"));
  if (!blocking && reasons.length === 0) return { ok: true, action: "deliver", citations, reasons };
  if (!blocking) return { ok: false, action: "deliver_flagged", citations, reasons };
  return {
    ok: false,
    action: settings.citation_mode === "reject" ? "reject" : "deliver_flagged",
    citations,
    reasons,
  };
}

/** Outbox event names (source `ai` + event, through automation_emit_event). */
export const AI81_EVENTS = {
  reviewFlagged: "ai.review_flagged",
  actionProposed: "ai.action_proposed",
  actionApproved: "ai.action_approved",
  evalRegressed: "ai.eval_regressed",
} as const;

/** Deterministic dedupe key per occurrence: one event per fact, never two. */
export function ai81Dedupe(event: string, subjectId: string, discriminator = ""): string {
  return `ai81:${event}:${subjectId}${discriminator ? `:${discriminator}` : ""}`.slice(0, 200);
}

export interface Ai81EvalSummary {
  total: number;
  passed: number;
  pass_rate: number;
  by_category: { category: string; total: number; passed: number; pass_rate: number }[];
}

export interface Ai81EvalVerdict {
  gate: "pass" | "fail";
  failures: string[];
  regressed: boolean;
  regression: { previous_pass_rate: number; drop: number } | null;
  rollback_recommended: boolean;
}

/**
 * Eval verdict over one run: overall + per-category thresholds, and regression
 * against the previous run of the same golden set. A regression (or a gate
 * failure) with rollback_on_regression recommends rolling the prompt/model
 * back to the last approved version — an admin action, never automatic.
 */
export function evalVerdict81(
  settings: Ai81Settings,
  run: Ai81EvalSummary,
  previous: { pass_rate: number } | null,
): Ai81EvalVerdict {
  const failures: string[] = [];
  if (run.total === 0) failures.push("no_cases");
  if (run.pass_rate < settings.eval_min_pass_rate)
    failures.push(`pass_rate ${run.pass_rate} below ${settings.eval_min_pass_rate}`);
  for (const c of run.by_category) {
    const floor = settings.eval_category_min[c.category] ?? 0;
    if (floor > 0 && c.pass_rate < floor)
      failures.push(`category ${c.category} ${c.pass_rate} below ${floor}`);
  }
  const drop = previous ? previous.pass_rate - run.pass_rate : 0;
  const regressed = !!previous && drop > settings.eval_regression_drop;
  return {
    gate: failures.length === 0 ? "pass" : "fail",
    failures,
    regressed,
    regression: previous ? { previous_pass_rate: previous.pass_rate, drop: Math.round(drop * 10000) / 10000 } : null,
    rollback_recommended: settings.rollback_on_regression && (regressed || failures.length > 0),
  };
}

/**
 * The model/prompt/provider change gate: a candidate fingerprint may activate
 * only with a recorded passing eval run that also clears the item-81
 * thresholds. Null = allowed; a string names the refusal.
 */
export function candidateGate81(
  settings: Ai81Settings,
  latest: (Ai81EvalSummary & { gate: string }) | null,
): string | null {
  if (!settings.enabled) return null;
  if (!latest) return "no recorded evaluation run for this model/prompt/provider candidate";
  if (latest.gate !== "pass") return "the latest evaluation run for this candidate did not pass";
  const v = evalVerdict81(settings, latest, null);
  return v.gate === "pass" ? null : `evaluation thresholds not met: ${v.failures.join("; ")}`;
}

/** The rollback target: the newest approved (not active) prompt version. */
export function rollbackTarget<T extends { version: string; status: string }>(versions: T[]): T | null {
  return versions.filter((v) => v.status === "approved").at(-1) ?? null;
}
/**
 * Item 81 (Master decision 551): AI registry + citations + eval, the enforcement
 * layer over the existing governance (ai-governance.ts: model registry entries,
 * prompt versions, golden sets, feedback, activation gate — none of it rebuilt
 * here). Decision 551 fixes the capability posture once for every AI door:
 * can_read / can_review / can_draft are true, can_execute is false and HITL is
 * mandatory — no setting may relax that, validateRegistry81 refuses it.
 *
 * Pure helpers, no I/O: the service supplies settings, the records the server
 * actually read for one run, and the previous eval run. The whole layer is
 * inert while the settings-engine flag `ai.registry_citations_eval` is OFF
 * (the shipped default), so nothing changes until an admin activates it.
 */

/** Decision 551 posture: read, review and draft only; execution is a human's. */
export const AI_CAPABILITY_POSTURE = {
  can_read: true,
  can_review: true,
  can_draft: true,
  can_execute: false,
  hitl_required: true,
} as const;

type Ai81CitationMode = "reject" | "flag";

export interface Ai81Settings {
  enabled: boolean;
  /** reject: an uncited/fabricated answer never reaches the caller. flag: it
   *  is delivered marked and queued for human review (ai.review_flagged). */
  citation_mode: Ai81CitationMode;
  require_citations: boolean;
  min_citations: number;
  /** A cited record older than this (by its server-side updated_at) is stale. */
  freshness_max_age_days: number;
  block_stale_citations: boolean;
  /** Eval thresholds: overall floor plus per-category floors (0 = inherit). */
  eval_min_pass_rate: number;
  eval_category_min: Record<string, number>;
  /** Pass-rate drop vs the previous run of the same set that is a regression. */
  eval_regression_drop: number;
  /** On regression, recommend rolling back to the last approved prompt/model
   *  (the rollback itself stays an admin action — can_execute is false). */
  rollback_on_regression: boolean;
  /** Days of correction feedback that feed golden-set candidates. */
  feedback_window_days: number;
  posture: { can_read: boolean; can_review: boolean; can_draft: boolean; can_execute: boolean; hitl_required: boolean };
}

export const AI81_DEFAULTS: Ai81Settings = {
  enabled: false,
  citation_mode: "reject",
  require_citations: true,
  min_citations: 1,
  freshness_max_age_days: 90,
  block_stale_citations: false,
  eval_min_pass_rate: 0.9,
  eval_category_min: { citations: 1, refusal: 1, rls_leak: 1, masking: 1, arabic_telecom: 0.85 },
  eval_regression_drop: 0.05,
  rollback_on_regression: true,
  feedback_window_days: 365,
  posture: { ...AI_CAPABILITY_POSTURE },
};

/** Merge a stored (possibly partial/absent) value over the OFF defaults. The
 *  posture is never taken from storage: decision 551 is not a setting. */
export function normalizeRegistry81(raw: unknown): Ai81Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const cats = (r.eval_category_min && typeof r.eval_category_min === "object"
    ? r.eval_category_min : {}) as Record<string, unknown>;
  const evalCategoryMin: Record<string, number> = { ...AI81_DEFAULTS.eval_category_min };
  for (const [k, v] of Object.entries(cats)) {
    if (/^[a-z_]{1,40}$/.test(k) && typeof v === "number") evalCategoryMin[k] = num(v, 0, 0, 1);
  }
  return {
    enabled: bool(r.enabled, false),
    citation_mode: r.citation_mode === "flag" ? "flag" : "reject",
    require_citations: bool(r.require_citations, true),
    min_citations: Math.round(num(r.min_citations, 1, 0, 50)),
    freshness_max_age_days: Math.round(num(r.freshness_max_age_days, 90, 1, 3650)),
    block_stale_citations: bool(r.block_stale_citations, false),
    eval_min_pass_rate: num(r.eval_min_pass_rate, 0.9, 0, 1),
    eval_category_min: evalCategoryMin,
    eval_regression_drop: num(r.eval_regression_drop, 0.05, 0, 1),
    rollback_on_regression: bool(r.rollback_on_regression, true),
    feedback_window_days: Math.round(num(r.feedback_window_days, 365, 7, 3650)),
    posture: { ...AI_CAPABILITY_POSTURE },
  };
}

/** Structural validation of a value an admin is about to save. Empty = valid.
 *  Any attempt to store can_execute=true or hitl_required=false is refused. */
export function validateRegistry81(raw: unknown): string[] {
  const errs: string[] = [];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.posture && typeof r.posture === "object" ? r.posture : {}) as Record<string, unknown>;
  if (p.can_execute === true) errs.push("decision 551: can_execute is always false; AI drafts, a human executes");
  if (p.hitl_required === false) errs.push("decision 551: HITL is mandatory and cannot be switched off");
  if (r.citation_mode !== undefined && r.citation_mode !== "reject" && r.citation_mode !== "flag")
    errs.push("citation_mode must be reject or flag");
  const s = normalizeRegistry81(raw);
  if (s.enabled && s.require_citations && s.min_citations < 1)
    errs.push("require_citations needs min_citations of at least 1");
  return errs;
}

/** One record the server read for a run (the only citable universe). */
export interface Ai81ReadRecord {
  kind: string;
  id: string;
  display?: string;
  /** Server-side last-change instant, when the reader knows it. */
  updated_at?: string | null;
}

interface Ai81Citation {
  record_id: string;
  kind: string | null;
  display: string | null;
  /** The exact marker as it appears in the answer: [record:<id>]. */
  marker: string;
  verified: boolean;
  fresh: boolean | null;
  age_days: number | null;
  /** Permission-checked origin link (EntityRelatedService door), when mappable. */
  origin_href: string | null;
  open_api: string | null;
}

export interface Ai81Verdict {
  ok: boolean;
  action: "deliver" | "deliver_flagged" | "reject";
  citations: Ai81Citation[];
  /** Machine-readable reasons, never record values. */
  reasons: string[];
}

const CITATION_RE = /\[record:([A-Za-z0-9][A-Za-z0-9_-]{0,63})\]/g;
const NUMBER_RE = /\d/;

/** AI record kind -> EntityRelatedService kind (origin verification door). */
export const AI81_ENTITY_KIND: Record<string, string> = {
  task: "task",
  document: "document",
  company: "company",
  "warehouse-item": "warehouse_item",
};

export function citationMarkers(answer: string): string[] {
  return [...new Set([...answer.matchAll(CITATION_RE)].map((m) => m[1]!))];
}

/** The instruction appended to the prompt while the layer is on. */
export function citationInstruction(): string {
  return "Cite every fact you take from a record with its marker [record:<id>] using the exact id shown for that record. "
    + "Never invent a marker. If no record supports a statement, say so plainly instead of stating it as fact.";
}

/**
 * Server-side citation verification for one answer. A marker is verified only
 * when its id is one of the records the server read for this run; anything
 * else is fabricated. An answer carrying numbers (facts) with fewer verified
 * citations than required is uncited. Fabricated markers and uncited answers
 * are rejected or flagged per settings; stale citations flag (or block when
 * block_stale_citations is on). Pure: freshness ages from updated_at vs now.
 */
export function verifyAnswerCitations(
  settings: Ai81Settings,
  answer: string,
  read: Ai81ReadRecord[],
  now: Date = new Date(),
): Ai81Verdict {
  const byId = new Map(read.map((r) => [r.id, r]));
  const citations: Ai81Citation[] = citationMarkers(answer).map((id) => {
    const rec = byId.get(id);
    const age = rec?.updated_at
      ? Math.max(0, (now.getTime() - new Date(rec.updated_at).getTime()) / 86_400_000)
      : null;
    const entityKind = rec ? AI81_ENTITY_KIND[rec.kind] : undefined;
    return {
      record_id: id,
      kind: rec?.kind ?? null,
      display: rec?.display ?? null,
      marker: `[record:${id}]`,
      verified: !!rec,
      fresh: age === null ? null : age <= settings.freshness_max_age_days,
      age_days: age === null ? null : Math.round(age * 10) / 10,
      origin_href: rec && entityKind ? `/entities/${entityKind}/${id}/related` : null,
      open_api: rec ? `/ai/records/${rec.kind}/${id}` : null,
    };
  });
  const reasons: string[] = [];
  const verified = citations.filter((c) => c.verified);
  if (citations.some((c) => !c.verified)) reasons.push("fabricated_citation");
  if (settings.require_citations && read.length > 0 && verified.length < settings.min_citations
      && (NUMBER_RE.test(answer) || verified.length === 0))
    reasons.push("uncited_answer");
  if (citations.some((c) => c.verified && c.fresh === false)) reasons.push("stale_citation");
  const blocking = reasons.includes("fabricated_citation") || reasons.includes("uncited_answer")
    || (settings.block_stale_citations && reasons.includes("stale_citation"));
  if (!blocking && reasons.length === 0) return { ok: true, action: "deliver", citations, reasons };
  if (!blocking) return { ok: false, action: "deliver_flagged", citations, reasons };
  return {
    ok: false,
    action: settings.citation_mode === "reject" ? "reject" : "deliver_flagged",
    citations,
    reasons,
  };
}

/** Outbox event names (source `ai` + event, through automation_emit_event). */
export const AI81_EVENTS = {
  reviewFlagged: "ai.review_flagged",
  actionProposed: "ai.action_proposed",
  actionApproved: "ai.action_approved",
  evalRegressed: "ai.eval_regressed",
} as const;

/** Deterministic dedupe key per occurrence: one event per fact, never two. */
export function ai81Dedupe(event: string, subjectId: string, discriminator = ""): string {
  return `ai81:${event}:${subjectId}${discriminator ? `:${discriminator}` : ""}`.slice(0, 200);
}

export interface Ai81EvalSummary {
  total: number;
  passed: number;
  pass_rate: number;
  by_category: { category: string; total: number; passed: number; pass_rate: number }[];
}

export interface Ai81EvalVerdict {
  gate: "pass" | "fail";
  failures: string[];
  regressed: boolean;
  regression: { previous_pass_rate: number; drop: number } | null;
  rollback_recommended: boolean;
}

/**
 * Eval verdict over one run: overall + per-category thresholds, and regression
 * against the previous run of the same golden set. A regression (or a gate
 * failure) with rollback_on_regression recommends rolling the prompt/model
 * back to the last approved version — an admin action, never automatic.
 */
export function evalVerdict81(
  settings: Ai81Settings,
  run: Ai81EvalSummary,
  previous: { pass_rate: number } | null,
): Ai81EvalVerdict {
  const failures: string[] = [];
  if (run.total === 0) failures.push("no_cases");
  if (run.pass_rate < settings.eval_min_pass_rate)
    failures.push(`pass_rate ${run.pass_rate} below ${settings.eval_min_pass_rate}`);
  for (const c of run.by_category) {
    const floor = settings.eval_category_min[c.category] ?? 0;
    if (floor > 0 && c.pass_rate < floor)
      failures.push(`category ${c.category} ${c.pass_rate} below ${floor}`);
  }
  const drop = previous ? previous.pass_rate - run.pass_rate : 0;
  const regressed = !!previous && drop > settings.eval_regression_drop;
  return {
    gate: failures.length === 0 ? "pass" : "fail",
    failures,
    regressed,
    regression: previous ? { previous_pass_rate: previous.pass_rate, drop: Math.round(drop * 10000) / 10000 } : null,
    rollback_recommended: settings.rollback_on_regression && (regressed || failures.length > 0),
  };
}

/**
 * The model/prompt/provider change gate: a candidate fingerprint may activate
 * only with a recorded passing eval run that also clears the item-81
 * thresholds. Null = allowed; a string names the refusal.
 */
export function candidateGate81(
  settings: Ai81Settings,
  latest: (Ai81EvalSummary & { gate: string }) | null,
): string | null {
  if (!settings.enabled) return null;
  if (!latest) return "no recorded evaluation run for this model/prompt/provider candidate";
  if (latest.gate !== "pass") return "the latest evaluation run for this candidate did not pass";
  const v = evalVerdict81(settings, latest, null);
  return v.gate === "pass" ? null : `evaluation thresholds not met: ${v.failures.join("; ")}`;
}

/** The rollback target: the newest approved (not active) prompt version. */
export function rollbackTarget<T extends { version: string; status: string }>(versions: T[]): T | null {
  return versions.filter((v) => v.status === "approved").at(-1) ?? null;
}
