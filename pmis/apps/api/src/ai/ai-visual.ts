import { z } from "zod";

/**
 * ISDP-09 (migration 12234): AI visual inspection as a human reviewer's assistant, first and only.
 * The model produces a DRAFT (findings, evidence, confidence, diff against the checklist); a person
 * approves or rejects that draft. Nothing here accepts a photo, a task or a quality record, sends
 * anything onward, or deletes anything: auto_accepted is always false and the decision door only
 * settles the draft itself. Pure helpers only - no model, no database - so the fake-provider tests
 * exercise the exact parsing the live path uses.
 */
const VISUAL_SCOPE_KINDS = ["quality_photo", "site", "task", "kcp"] as const;
type VisualScopeKind = (typeof VISUAL_SCOPE_KINDS)[number];

export interface AiVisualSettings {
  scope_kinds: VisualScopeKind[];
  /** Vision model override; empty = the active provider's default model. */
  model: string;
  max_images: number;
  max_image_mb: number;
  min_confidence: number;
  retention_days: number;
  draft_ttl_days: number;
  /** 0 = no cap. Compared against cost_per_call summed over today's drafts. */
  daily_cost_cap: number;
  cost_per_call: number;
  cost_unit: string;
  allow_external: boolean;
  emergency_stop: boolean;
  auto_request_on_photo: boolean;
  notify_reviewers: boolean;
  require_different_reviewer: boolean;
  escalation_hours: number;
}

export const AI_VISUAL_DEFAULTS: AiVisualSettings = {
  scope_kinds: ["quality_photo", "site", "task", "kcp"],
  model: "",
  max_images: 4,
  max_image_mb: 10,
  min_confidence: 0.6,
  retention_days: 365,
  draft_ttl_days: 30,
  daily_cost_cap: 0,
  cost_per_call: 0,
  cost_unit: "USD",
  allow_external: false,
  emergency_stop: false,
  auto_request_on_photo: false,
  notify_reviewers: true,
  require_different_reviewer: true,
  escalation_hours: 48,
};

export const visualSettingsBody = z.object({
  scope_kinds: z.array(z.enum(VISUAL_SCOPE_KINDS)).min(1).max(4),
  model: z.string().max(120),
  max_images: z.number().int().min(1).max(4),
  max_image_mb: z.number().int().min(1).max(10),
  min_confidence: z.number().min(0).max(1),
  retention_days: z.number().int().min(7).max(3650),
  draft_ttl_days: z.number().int().min(1).max(365),
  daily_cost_cap: z.number().min(0).max(1000000),
  cost_per_call: z.number().min(0).max(10000),
  cost_unit: z.string().min(1).max(10),
  allow_external: z.boolean(),
  emergency_stop: z.boolean(),
  auto_request_on_photo: z.boolean(),
  notify_reviewers: z.boolean(),
  require_different_reviewer: z.boolean(),
  escalation_hours: z.number().int().min(1).max(720),
}).strict();

export const checklistItem = z.object({
  code: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(300),
  expected: z.string().trim().max(500).optional(),
}).strict();
export type ChecklistItem = z.infer<typeof checklistItem>;

const finding = z.object({
  code: z.string().trim().min(1).max(80),
  status: z.enum(["pass", "fail", "unclear"]),
  confidence: z.number().min(0).max(1),
  evidence: z.string().trim().max(1000).default(""),
  note: z.string().trim().max(1000).default(""),
}).strict();
type VisualFinding = z.infer<typeof finding>;

const modelReply = z.object({
  summary: z.string().trim().min(1).max(4000),
  overall_confidence: z.number().min(0).max(1),
  findings: z.array(finding).min(1).max(100),
}).strict();

export interface VisualDraft {
  summary: string;
  overall_confidence: number;
  findings: VisualFinding[];
  /** Checklist expectation vs what the model saw, one row per checklist item (plus unlisted findings). */
  diff: { code: string; label: string; expected: string | null; observed: string; confidence: number | null; evidence: string }[];
  low_confidence: string[];
  human_decision_required: true;
  auto_accepted: false;
}

/** The prompt: assistant framing, closed JSON, evidence per finding, no acceptance verdict. */
export function visualPrompt(checklist: ChecklistItem[], contextLines: string[], instruction?: string): string {
  return [
    "You are an assistant to a human quality reviewer inspecting telecom site-delivery photos.",
    "You do NOT accept or reject the work. You draft findings for the reviewer, who decides.",
    "Use only what is visible in the attached image(s) and the context below; never invent facts.",
    "Answer with ONLY a JSON object, no prose, no code fences:",
    '{"summary":"short draft summary","overall_confidence":0.0,"findings":[{"code":"checklist code","status":"pass|fail|unclear","confidence":0.0,"evidence":"what is visible","note":"what the reviewer should check"}]}',
    "One finding per checklist item, same code. Use unclear when the photo does not show it.",
    ...contextLines,
    "Checklist:",
    ...checklist.map((c) => `- ${c.code}: ${c.label}${c.expected ? ` (expected: ${c.expected})` : ""}`),
    instruction ? `Reviewer instruction: ${instruction}` : "",
  ].filter(Boolean).join("\n");
}

/** Parses the model reply (strict; a malformed reply is an error, never a guessed draft) and builds the diff. */
export function parseVisualReply(text: string, checklist: ChecklistItem[], minConfidence: number): VisualDraft {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("visual reply is not JSON");
  const parsed = modelReply.safeParse(JSON.parse(text.slice(start, end + 1)));
  if (!parsed.success) throw new Error("visual reply does not match the closed shape");
  const byCode = new Map(parsed.data.findings.map((f) => [f.code, f]));
  const diff = checklist.map((c) => {
    const f = byCode.get(c.code);
    return {
      code: c.code, label: c.label, expected: c.expected ?? null,
      observed: f ? f.status : "unclear",
      confidence: f ? f.confidence : null,
      evidence: f ? f.evidence : "",
    };
  });
  for (const f of parsed.data.findings) {
    if (!checklist.some((c) => c.code === f.code))
      diff.push({ code: f.code, label: f.code, expected: null, observed: f.status, confidence: f.confidence, evidence: f.evidence });
  }
  return {
    summary: parsed.data.summary,
    overall_confidence: parsed.data.overall_confidence,
    findings: parsed.data.findings,
    diff,
    low_confidence: parsed.data.findings.filter((f) => f.confidence < minConfidence).map((f) => f.code),
    human_decision_required: true,
    auto_accepted: false,
  };
}

/** Cost gate: today's summed estimate plus this call stays within the cap (0 cap = unlimited). */
export function visualCostAllowed(settings: AiVisualSettings, spentToday: number): boolean {
  return settings.daily_cost_cap <= 0 || spentToday + settings.cost_per_call <= settings.daily_cost_cap;
}
