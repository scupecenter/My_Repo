/**
 * ISDP-01 Rollout Plan / One Plan — pure rules (migration 9799).
 * The database doors own matching, approval and generation; these helpers pin the
 * document shape the API accepts, the Diff vocabulary the preview stores, and the
 * AI-draft guard (draft only, human review, never approve/apply/send).
 */
export interface RolloutLineInput {
  site_code: string;
  activity_code: string;
  wbs_code?: string | null;
  parent_wbs_code?: string | null;
  plc_stage_code?: string | null;
  planned_start?: string | null;
  planned_finish?: string | null;
  duration_days?: number;
  predecessor_activity_codes?: string[];
  [key: string]: unknown;
}

export type RolloutDiffAction =
  | "create" | "update" | "unchanged" | "skip_done" | "conflict" | "error";

export interface RolloutLineError { line: number; code: string; message: string }

/** Document-level checks that need no database: duplicates, date order, predecessor graph. */
export function rolloutLineErrors(lines: RolloutLineInput[]): RolloutLineError[] {
  const errors: RolloutLineError[] = [];
  const seen = new Map<string, number>();
  const activitiesBySite = new Map<string, Set<string>>();
  lines.forEach((line, index) => {
    const at = index + 1;
    const key = `${line.site_code}|${line.activity_code}`;
    if (seen.has(key)) {
      errors.push({ line: at, code: "duplicate_line",
        message: `Site ${line.site_code} activity ${line.activity_code} already appears on line ${seen.get(key)}.` });
    } else {
      seen.set(key, at);
    }
    if (!activitiesBySite.has(line.site_code)) activitiesBySite.set(line.site_code, new Set());
    activitiesBySite.get(line.site_code)!.add(line.activity_code);
    if (line.planned_start && line.planned_finish && line.planned_finish < line.planned_start) {
      errors.push({ line: at, code: "date_order", message: "planned_finish is before planned_start." });
    }
    if (line.wbs_code && line.parent_wbs_code && line.wbs_code === line.parent_wbs_code) {
      errors.push({ line: at, code: "wbs_parent_self", message: "A WBS node cannot be its own parent." });
    }
  });
  lines.forEach((line, index) => {
    for (const pred of line.predecessor_activity_codes ?? []) {
      if (pred === line.activity_code) {
        errors.push({ line: index + 1, code: "predecessor_self", message: "An activity cannot precede itself." });
      } else if (!activitiesBySite.get(line.site_code)?.has(pred)) {
        errors.push({ line: index + 1, code: "predecessor_missing",
          message: `Predecessor ${pred} is not a line for site ${line.site_code} in this plan.` });
      }
    }
  });
  // Cycle check per site over predecessor edges (iterative DFS, no recursion limit surprises).
  for (const [site, activities] of activitiesBySite) {
    const edges = new Map<string, string[]>();
    for (const line of lines.filter((l) => l.site_code === site)) {
      edges.set(line.activity_code, [...new Set([...(edges.get(line.activity_code) ?? []), ...(line.predecessor_activity_codes ?? []).filter((p) => activities.has(p))])]);
    }
    const state = new Map<string, number>(); // 1 visiting, 2 done
    const visit = (node: string, path: string[]): boolean => {
      if (state.get(node) === 2) return false;
      if (state.get(node) === 1) {
        errors.push({ line: 0, code: "predecessor_cycle",
          message: `Predecessor cycle on site ${site}: ${[...path, node].join(" -> ")}.` });
        return true;
      }
      state.set(node, 1);
      for (const next of edges.get(node) ?? []) {
        if (visit(next, [...path, node])) return true;
      }
      state.set(node, 2);
      return false;
    };
    for (const activity of activities) {
      if (visit(activity, [])) break;
    }
  }
  return errors;
}

/** The Diff classification the preview door applies, mirrored for tests and the UI legend. */
export function classifyRolloutDiff(input: {
  taskState: string | null;
  hasTask: boolean;
  hasWbsNode: boolean;
  datesDiffer: boolean;
  hasErrors: boolean;
}): RolloutDiffAction {
  if (input.hasTask && input.taskState === "approved") return "skip_done";
  if (input.hasTask && (input.taskState === "na" || input.taskState === "skipped")) return "conflict";
  if (input.hasErrors) return "error";
  if (!input.hasTask && !input.hasWbsNode) return "create";
  return input.datesDiffer ? "update" : "unchanged";
}

export function summariseRolloutDiff(actions: RolloutDiffAction[]): Record<RolloutDiffAction, number> {
  const out: Record<RolloutDiffAction, number> = {
    create: 0, update: 0, unchanged: 0, skip_done: 0, conflict: 0, error: 0,
  };
  for (const action of actions) out[action] += 1;
  return out;
}

/**
 * AI/Ask guard: a proposal is a draft with a rationale and a confidence, nothing more.
 * It carries no approval, no apply instruction and no evidence change; a human reviews
 * the preview Diff and decides through the governed doors.
 */
export function aiDraftErrors(input: {
  source_kind?: string;
  ai_rationale?: { summary?: string; confidence?: number; sources?: string[] } | null;
  decision?: string;
  apply?: boolean;
}): string[] {
  const errors: string[] = [];
  if (input.source_kind !== "ai_draft") errors.push("source_kind must be ai_draft on the AI draft door.");
  if (!input.ai_rationale?.summary?.trim()) errors.push("ai_rationale.summary is required.");
  const confidence = input.ai_rationale?.confidence;
  if (typeof confidence !== "number" || confidence < 0 || confidence > 1) {
    errors.push("ai_rationale.confidence is a number from 0 to 1.");
  }
  if (input.decision) errors.push("An AI draft never carries a decision; a human approves or rejects.");
  if (input.apply) errors.push("An AI draft never applies itself; a human applies after approval.");
  return errors;
}
