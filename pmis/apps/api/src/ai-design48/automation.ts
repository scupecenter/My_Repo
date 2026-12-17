/**
 * AI design-only completion slice (automation + operations manager):
 * AI-05.01, AI-05.02, AI-05.05, AI-05.09, AI-05.11, SYS-09, INT-05,
 * SURF-01, SURF-02. Pure deterministic engine; execution goes only through
 * registered tools, every run is logged, idempotency is enforced by key.
 */
export type Trigger =
  | { kind: 'event'; event: string }
  | { kind: 'schedule'; cron: string }
  | { kind: 'threshold'; metric: string; operator: '>' | '<' | '>=' | '<='; value: number }
  | { kind: 'absence'; event: string; withinHours: number };
export type RunMode = 'simulate' | 'approve-each' | 'automatic-bounded';
export interface AutomationAction { tool: string; params: Record<string, unknown> }
export interface AutomationDefinition {
  id: string; tenantId: string; name: string; trigger: Trigger;
  conditions: Array<{ field: string; equals: unknown }>;
  actions: AutomationAction[]; scope: { projectIds: string[] };
  ownerId: string; version: number; mode: RunMode; enabled: boolean;
  bounds: { maxActionsPerRun: number; maxRunsPerDay: number };
}
export const AUTOMATION_PERMISSIONS = ['ai.automation.read', 'ai.automation.manage', 'ai.automation.approve', 'ai.ops.manage'] as const;
export function validateAutomation(def: AutomationDefinition, registeredTools: string[]): string[] {
  const errors: string[] = [];
  if (!def.ownerId) errors.push('owner required');
  if (def.version < 1) errors.push('version must start at 1');
  if (!def.actions.length) errors.push('at least one action required');
  for (const a of def.actions) if (!registeredTools.includes(a.tool)) errors.push(`unregistered tool ${a.tool}`);
  if (def.mode === 'automatic-bounded' && (def.bounds.maxActionsPerRun < 1 || def.bounds.maxRunsPerDay < 1)) {
    errors.push('automatic mode requires positive bounds');
  }
  return errors;
}
/** Mode promotion needs a documented approval; demotion is always allowed. */
export function promoteMode(def: AutomationDefinition, next: RunMode, approval?: { by: string; at: string; note: string }): AutomationDefinition {
  const order: RunMode[] = ['simulate', 'approve-each', 'automatic-bounded'];
  if (order.indexOf(next) > order.indexOf(def.mode) && !approval?.by) {
    throw new Error('mode promotion requires documented approval');
  }
  return { ...def, mode: next, version: def.version + 1 };
}
export interface RunLog {
  id: string; automationId: string; version: number; trigger: Trigger; startedAt: string;
  finishedAt?: string; mode: RunMode; plannedActions: AutomationAction[];
  executedActions: AutomationAction[]; status: 'simulated' | 'awaiting-approval' | 'executed' | 'stopped' | 'failed';
  idempotencyKey: string; error?: string;
}
export function conditionsMet(def: AutomationDefinition, event: Record<string, unknown>): boolean {
  return def.conditions.every((c) => event[c.field] === c.equals);
}
/** One run: simulate never executes; approve-each parks; automatic executes within bounds. Idempotent per key. */
export function runAutomation(
  def: AutomationDefinition, event: Record<string, unknown>, idempotencyKey: string,
  priorRuns: RunLog[], nowIso: string,
): RunLog {
  const base: RunLog = {
    id: `run:${idempotencyKey}`, automationId: def.id, version: def.version, trigger: def.trigger,
    startedAt: nowIso, mode: def.mode, plannedActions: def.actions, executedActions: [],
    status: 'simulated', idempotencyKey,
  };
  if (priorRuns.some((r) => r.idempotencyKey === idempotencyKey)) return { ...base, status: 'stopped', error: 'duplicate idempotency key' };
  if (!def.enabled) return { ...base, status: 'stopped', error: 'automation disabled' };
  if (!conditionsMet(def, event)) return { ...base, status: 'stopped', error: 'conditions not met' };
  const today = priorRuns.filter((r) => r.automationId === def.id && r.startedAt.slice(0, 10) === nowIso.slice(0, 10)).length;
  if (today >= def.bounds.maxRunsPerDay) return { ...base, status: 'stopped', error: 'daily run bound reached' };
  if (def.mode === 'simulate') return base;
  if (def.mode === 'approve-each') return { ...base, status: 'awaiting-approval' };
  return { ...base, status: 'executed', executedActions: def.actions.slice(0, def.bounds.maxActionsPerRun), finishedAt: nowIso };
}
export function stopAutomation(def: AutomationDefinition): AutomationDefinition { return { ...def, enabled: false }; }

// AI-05.09 / AI-05.11 operations manager: goal plan, progress vs plan, stop with report.
export interface OpsTask { id: string; title: string; ownerId: string; dueAt: string; state: 'pending' | 'done' | 'blocked' }
export interface OpsPlan { id: string; goal: string; tasks: OpsTask[]; state: 'active' | 'stopped' | 'done' }
export function opsProgress(plan: OpsPlan, nowIso: string): { done: number; late: OpsTask[]; blocked: OpsTask[]; percent: number; needsReplan: boolean } {
  const now = new Date(nowIso).getTime();
  const done = plan.tasks.filter((t) => t.state === 'done').length;
  const late = plan.tasks.filter((t) => t.state !== 'done' && new Date(t.dueAt).getTime() < now);
  const blocked = plan.tasks.filter((t) => t.state === 'blocked');
  return { done, late, blocked, percent: plan.tasks.length ? Math.round((done / plan.tasks.length) * 100) : 100, needsReplan: late.length > 0 || blocked.length > 0 };
}
export function stopOpsPlan(plan: OpsPlan): { plan: OpsPlan; report: { done: string[]; notDone: string[] } } {
  return {
    plan: { ...plan, state: 'stopped' },
    report: {
      done: plan.tasks.filter((t) => t.state === 'done').map((t) => t.id),
      notDone: plan.tasks.filter((t) => t.state !== 'done').map((t) => t.id),
    },
  };
}
// INT-05 one action path: Ask button, automation and ops manager share the same dispatch + approval gate.
export type ActionOrigin = 'ask' | 'automation' | 'ops-manager';
export function dispatchAction(origin: ActionOrigin, action: AutomationAction, opts: { approved: boolean; writeTool: boolean }): { allowed: boolean; reason: string } {
  if (opts.writeTool && !opts.approved) return { allowed: false, reason: `${origin}: write action requires approval` };
  return { allowed: true, reason: `${origin}: dispatched via single action path to ${action.tool}` };
}
// SURF-01 / SURF-02 complete surfaces described as data so every client renders the same contract.
export const AUTOMATION_SURFACE = {
  list: ['search', 'filter-by-owner', 'filter-by-mode', 'filter-by-state'],
  detail: ['trigger', 'conditions', 'actions', 'scope', 'owner', 'version', 'mode', 'bounds'],
  operations: ['create', 'edit', 'simulate', 'approve', 'enable', 'disable', 'stop', 'run-log'],
} as const;
export const OPS_SURFACE = {
  list: ['goals', 'plans', 'tasks', 'progress-vs-plan'],
  detail: ['goal', 'plan', 'task-owners', 'due-dates', 'late', 'blocked', 'escalations'],
  operations: ['create-goal', 'review-plan', 'approve-plan', 'track', 'replan', 'stop-with-report'],
} as const;
