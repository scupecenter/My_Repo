/**
 * Operations manager + natural-language automation drafts (AI-05). Deterministic and pure.
 * It only ever produces a draft plan and a historical simulation: nothing executes here, the draft
 * stays off, activation goes through the existing automation centre / governed write proposals with
 * their approvals, and the plan runs with the requester's permissions only (never wider).
 * High-impact actions always stop at an approval gate; retries are safe (idempotency key per step,
 * bounded attempts, no retry of a non-idempotent or high-impact step).
 */
export interface OpsHistoryEvent { at: string; kind: string; record_id?: string; detail?: string }
export interface ExistingAutomation { id: string; trigger: string; action: string; target?: string }
interface OpsStep {
  step: number; kind: string; detail: string; depends_on: number[];
  approval_required: boolean; high_impact: boolean; idempotency_key: string;
  retry: { max_attempts: number; backoff_seconds: number; safe: boolean };
}
export interface OpsPlan {
  status: "draft"; executed: false; enabled: false; mode: "simulate_only";
  instruction: string; requester_scope: "requester_only";
  trigger: string; actions: string[]; steps: OpsStep[];
  simulation: { basis: "historical_events"; events_considered: number; would_act_on: string[]; records_affected: number; executed: false; note: string };
  loops: string[]; conflicts: string[];
  impact: { risk: "low" | "review" | "high"; approval_required: true; high_impact_actions: string[] };
  activation: string;
}
const TRIGGERS: [string, string[]][] = [
  ["schedule_daily", ["daily", "every day", "يوميا", "كل يوم"]],
  ["schedule_weekly", ["weekly", "every week", "أسبوعيا", "كل أسبوع"]],
  ["on_threshold", ["exceeds", "above", "overdue", "يتجاوز", "متأخر"]],
  ["on_event", ["when", "whenever", "on creation", "عند", "عندما"]],
];
const ACTIONS: [string, string[], boolean][] = [
  ["create_record", ["create", "add record", "إنشاء", "أنشئ"], false],
  ["comment", ["comment", "تعليق", "علّق"], false],
  ["assign", ["assign", "إسناد", "أسند"], false],
  ["notify", ["notify", "remind", "إشعار", "ذكّر"], false],
  ["move_status", ["move", "transition", "نقل", "انقل"], true],
  ["approve", ["approve", "اعتماد", "اعتمد"], true],
  ["send_external", ["send email", "send message", "إرسال", "أرسل"], true],
  ["delete", ["delete", "remove", "حذف", "احذف"], true],
  ["pay", ["pay", "payment", "دفع", "ادفع"], true],
];
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
/** Cycle detection over automation trigger->action edges, including the proposed draft. */
export function detectLoops(existing: ExistingAutomation[], proposed: { trigger: string; action: string }): string[] {
  const edges = new Map<string, string[]>();
  const add = (a: string, b: string) => edges.set(a, [...(edges.get(a) ?? []), b]);
  for (const a of existing) add(a.trigger, a.action);
  add(proposed.trigger, proposed.action);
  const loops: string[] = [];
  if (proposed.trigger === proposed.action) loops.push(`self-loop: trigger and action are both ${proposed.trigger}`);
  const stack: string[] = []; const done = new Set<string>();
  const visit = (node: string): void => {
    if (stack.includes(node)) { loops.push(`automation loop: ${[...stack.slice(stack.indexOf(node)), node].join(" -> ")}`); return; }
    if (done.has(node)) return;
    stack.push(node);
    for (const next of edges.get(node) ?? []) visit(next);
    stack.pop(); done.add(node);
  };
  for (const node of edges.keys()) visit(node);
  return [...new Set(loops)];
}
const DEFAULT_OPTS = { requester_id: "requester" };
export function planOps(
  instruction: string,
  opts: { requester_id: string; history?: OpsHistoryEvent[]; existing?: ExistingAutomation[]; max_records?: number } = DEFAULT_OPTS,
): OpsPlan {
  const text = instruction.toLowerCase();
  const trigger = TRIGGERS.find(([, words]) => words.some((w) => text.includes(w)))?.[0] ?? "manual";
  const found = ACTIONS.filter(([, words]) => words.some((w) => text.includes(w)));
  const actions = found.map(([k]) => k);
  const high = found.filter(([, , h]) => h).map(([k]) => k);
  const history = opts.history ?? [];
  const cap = Math.min(Math.max(opts.max_records ?? 100, 1), 1000);
  // Historical simulation: which past events would this draft have acted on? Nothing is executed.
  const would = history
    .filter((e) => trigger === "manual" || e.kind === trigger || actions.includes(e.kind))
    .map((e) => e.record_id ?? e.kind)
    .slice(0, cap);
  const loops = detectLoops(opts.existing ?? [], { trigger, action: actions[0] ?? "none" });
  if (trigger !== "manual" && actions.some((a) => ["create_record", "move_status"].includes(a))) {
    loops.push("trigger action may re-trigger itself: add a guard condition and a per-record idempotency key before activation");
  }
  const conflicts: string[] = [];
  for (const a of opts.existing ?? []) {
    if (a.trigger === trigger && actions.includes(a.action)) conflicts.push(`existing automation ${a.id} already does ${a.action} on ${trigger}; resolve before activating both`);
  }
  if (actions.includes("delete")) conflicts.push("deletion is never automated: route it as a governed proposal for human approval");
  if (actions.includes("pay") || actions.includes("approve")) conflicts.push("payment/final approval is never automatic: a person decides (AI-05.10)");
  const base = hash(`${opts.requester_id}:${instruction}`);
  const mk = (step: number, kind: string, detail: string, approval: boolean, highImpact: boolean): OpsStep => ({
    step, kind, detail, depends_on: step === 1 ? [] : [step - 1],
    approval_required: approval, high_impact: highImpact,
    idempotency_key: `ops-${base}-${step}`,
    retry: { max_attempts: highImpact ? 1 : 3, backoff_seconds: 30, safe: !highImpact },
  });
  const steps: OpsStep[] = [
    mk(1, "trigger", trigger === "manual" ? "manual start (no trigger named)" : `on: ${trigger}`, false, false),
    mk(2, "preview", `simulate over ${history.length} historical events as the requester only; ${would.length} records would be affected; nothing changes`, false, false),
    mk(3, "qc", "run unified QC on the affected records; blockers quarantine and stop the plan", false, false),
    mk(4, "approval", "a named approver confirms the simulated diff and record count", true, high.length > 0),
    mk(5, "execute", actions.length ? `through existing governed doors only: ${actions.join(", ")}` : "no recognised action: refine the instruction", high.length > 0, high.length > 0),
    mk(6, "monitor", "idempotency key per record and step, daily cap, dead-letter list, instant stop, full run audit", false, false),
  ];
  return {
    status: "draft", executed: false, enabled: false, mode: "simulate_only",
    instruction, requester_scope: "requester_only", trigger, actions, steps,
    simulation: {
      basis: "historical_events", events_considered: history.length, would_act_on: would,
      records_affected: would.length, executed: false,
      note: "historical simulation only; re-run the preview on current data before any approval",
    },
    loops: [...new Set(loops)], conflicts,
    impact: { risk: high.length ? "high" : loops.length || conflicts.length ? "review" : "low", approval_required: true, high_impact_actions: high },
    activation: "create it in the automation centre from this draft; it stays off (simulate_only) until approved there",
  };
}
