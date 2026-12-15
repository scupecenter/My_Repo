/**
 * Project Life Cycle (PLC) WBS / task / Sequence / Workflow rules —
 * carrier #3873.
 *
 * Item-specific rule code for PLC-029..PLC-040,
 * which had no specific pushed code of their own. #3873 owns WBS,
 * dependencies and Workflow linking; PLC (#3916) owns the stage and
 * the project life-cycle copy, and the assignment contract in
 * plc-wbs-assignment.ts binds a task or milestone to one stage and
 * one same-project package. This module adds the package, tree,
 * task, Sequence and Workflow rules those items name; it creates no
 * second WBS editor, no parallel tree and no second workflow editor.
 *
 * Pure module: it decides and computes, it writes nothing. The SQL
 * doors in this carrier enforce the same rules again server-side in
 * the following waves; no migration is added here. AI/Ask is
 * proposal + diff + draft only; no write outside the system in the
 * first release. No completion claim.
 */

function fail(message: string): never {
  throw new Error(`plc wbs/sequence: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}
function iso(value: string, label: string): number {
  const t = Date.parse(value);
  if (Number.isNaN(t)) fail(`${label} must be an ISO instant`);
  return t;
}

/* PLC-029: a WBS package is fully defined. */
export interface PlcWbsPackage {
  id: string; code: string; stageCode: string; deliverable: string;
  ownerId: string; scopeIn: string[]; scopeOut: string[];
  acceptanceCriteria: string[]; plannedStart: string; plannedFinish: string;
  cost: number; currency: string; dictionaryDefinition: string;
}
export function assertPlcWbsPackage(p: PlcWbsPackage, siblingCodes: string[]): PlcWbsPackage {
  req(p.id, 'package id'); req(p.code, 'package code'); req(p.stageCode, 'package stage');
  req(p.deliverable, 'package deliverable'); req(p.ownerId, 'package owner');
  req(p.dictionaryDefinition, 'package dictionary definition'); req(p.currency, 'package currency');
  if (siblingCodes.includes(p.code)) fail(`WBS package code ${p.code} is unique (PLC-029)`);
  if (!p.scopeIn.length || !p.scopeOut.length) {
    fail('a WBS package states scope in and scope out (PLC-029)');
  }
  if (!p.acceptanceCriteria.length) fail('a WBS package states acceptance criteria (PLC-029)');
  if (iso(p.plannedFinish, 'package finish') < iso(p.plannedStart, 'package start')) {
    fail('a WBS package finish never precedes its start (PLC-029)');
  }
  if (!(p.cost >= 0)) fail('a WBS package cost is never negative (PLC-029)');
  return p;
}

/* PLC-030: one parent, no cycles, frozen baseline, no double count. */
export interface PlcWbsNode {
  id: string; parentId: string | null; progress: number; cost: number;
}
export function assertPlcWbsTree(nodes: PlcWbsNode[]): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) fail('each WBS node is defined once, under one parent (PLC-030)');
  for (const node of nodes) {
    if (node.parentId !== null && !byId.has(node.parentId)) {
      fail(`WBS node ${node.id} parent ${node.parentId} exists in the tree (PLC-030)`);
    }
    const seen = new Set<string>();
    let cursor: PlcWbsNode | undefined = node;
    while (cursor?.parentId) {
      if (seen.has(cursor.parentId)) fail(`WBS tree has no cycles; cycle at ${cursor.parentId} (PLC-030)`);
      seen.add(cursor.parentId);
      cursor = byId.get(cursor.parentId);
    }
  }
}
export function plcWbsRollup(nodes: PlcWbsNode[]): { progress: number; cost: number } {
  assertPlcWbsTree(nodes);
  const parents = new Set(nodes.map((n) => n.parentId).filter(Boolean));
  const leaves = nodes.filter((n) => !parents.has(n.id));
  if (!leaves.length) return { progress: 0, cost: 0 };
  const cost = leaves.reduce((sum, n) => sum + n.cost, 0);
  const progress = cost > 0
    ? leaves.reduce((sum, n) => sum + n.progress * n.cost, 0) / cost
    : leaves.reduce((sum, n) => sum + n.progress, 0) / leaves.length;
  return { progress, cost };
}
export function assertPlcWbsBaselineChange(input: {
  baselineFrozen: boolean; changeApproved: boolean; silentEdit: boolean;
}): void {
  if (input.silentEdit) fail('a frozen WBS baseline is never edited silently (PLC-030)');
  if (input.baselineFrozen && !input.changeApproved) {
    fail('changing a frozen WBS baseline is an approved change (PLC-030)');
  }
}

/* PLC-031: a task starts from one origin and inherits its context.
 * The origin (stage, WBS package, template, milestone or gate
 * condition) belongs to one project; the inherited project / stage /
 * package context is server-checked, a cross-project origin or
 * package is refused, and an explicit override that disagrees with
 * the origin stops the save naming both values — context is never
 * moved silently and no second task editor is created. */
export type PlcTaskOriginKind =
  | 'stage' | 'wbs_package' | 'template' | 'milestone' | 'gate_condition';
export interface PlcTaskOrigin {
  kind: PlcTaskOriginKind;
  originId: string;
  /** Project that owns the origin, read server-side. */
  projectId: string;
  stageCode: string;
  wbsPackageId: string | null;
  /** Project that owns the WBS package, read server-side. */
  wbsPackageProjectId: string | null;
}
export interface PlcTaskContext {
  projectId: string;
  stageCode: string;
  wbsPackageId: string | null;
  originKind: PlcTaskOriginKind;
  originId: string;
  inherited: ('project' | 'stage' | 'wbs_package')[];
}
export function resolvePlcTaskContext(input: {
  projectId: string;
  copyStageCodes: string[];
  origin: PlcTaskOrigin;
  /** Explicit values the caller typed; disagreement stops the save. */
  explicitStageCode?: string | null;
  explicitWbsPackageId?: string | null;
}): PlcTaskContext {
  const o = input.origin;
  req(input.projectId, 'task project');
  req(o.originId, 'task origin');
  if (!['stage', 'wbs_package', 'template', 'milestone', 'gate_condition'].includes(o.kind)) {
    fail('a task starts from a stage, WBS package, template, milestone or gate condition (PLC-031)');
  }
  if (o.projectId !== input.projectId) {
    fail('task origin belongs to another project; cross-project binding is refused (PLC-031)');
  }
  req(o.stageCode, 'task origin stage');
  if (!input.copyStageCodes.includes(o.stageCode)) {
    fail(`stage ${o.stageCode} is not a stage of this project copy (PLC-031)`);
  }
  if (o.kind === 'wbs_package' && !o.wbsPackageId) {
    fail('a task started from a WBS package names that package (PLC-031)');
  }
  if (o.wbsPackageId && o.wbsPackageProjectId !== input.projectId) {
    fail('WBS package belongs to another project; cross-project binding is refused (PLC-031)');
  }
  if (input.explicitStageCode && input.explicitStageCode !== o.stageCode) {
    fail(`explicit stage ${input.explicitStageCode} disagrees with origin stage ${o.stageCode}; conflict stops the save (PLC-031)`);
  }
  if (input.explicitWbsPackageId && o.wbsPackageId
      && input.explicitWbsPackageId !== o.wbsPackageId) {
    fail(`explicit WBS package ${input.explicitWbsPackageId} disagrees with origin package ${o.wbsPackageId}; conflict stops the save (PLC-031)`);
  }
  const wbsPackageId = o.wbsPackageId ?? input.explicitWbsPackageId ?? null;
  const inherited: PlcTaskContext['inherited'] = ['project', 'stage'];
  if (o.wbsPackageId) inherited.push('wbs_package');
  return {
    projectId: input.projectId, stageCode: o.stageCode, wbsPackageId,
    originKind: o.kind, originId: o.originId, inherited,
  };
}

/* PLC-032: a task is fully defined; blocking is owned and dated. */
export interface PlcTask {
  id: string; ownerId: string; assigneeIds: string[]; reviewerId: string;
  dueAt: string; priority: 'low' | 'normal' | 'high' | 'critical';
  effortHours: number; state: string; dependencyIds: string[];
  evidence: string[]; linkIds: string[];
  blocked?: { reason: string; removalOwnerId: string; followUpAt: string } | null;
}
export function assertPlcTask(t: PlcTask): PlcTask {
  req(t.id, 'task id'); req(t.ownerId, 'task owner'); req(t.reviewerId, 'task reviewer');
  req(t.state, 'task state'); iso(t.dueAt, 'task due date');
  if (!t.assigneeIds.length) fail('a task names its assignees (PLC-032)');
  if (!(t.effortHours >= 0)) fail('task effort is never negative (PLC-032)');
  if (t.blocked) {
    req(t.blocked.reason, 'task block reason');
    req(t.blocked.removalOwnerId, 'task block removal owner');
    iso(t.blocked.followUpAt, 'task block follow-up date');
  }
  return t;
}

/* PLC-033: completion needs evidence/review; reopening recalculates. */
export function assessPlcTaskCompletion(input: {
  evidenceRequired: boolean; evidenceVerified: boolean;
  reviewRequired: boolean; reviewPassed: boolean;
}): { completable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (input.evidenceRequired && !input.evidenceVerified) reasons.push('evidence not verified');
  if (input.reviewRequired && !input.reviewPassed) reasons.push('review not passed');
  return { completable: reasons.length === 0, reasons };
}
export function reopenPlcTask(input: {
  reason: string; approved: boolean;
}): { recalculate: ('stage' | 'milestone' | 'gate')[] } {
  req(input.reason, 'task reopen reason');
  if (!input.approved) fail('reopening a task is approved (PLC-033)');
  return { recalculate: ['stage', 'milestone', 'gate'] };
}

/* PLC-034: Sequence link types, lag/lead, calendar, timezone, stage. */
export type PlcSequenceLinkType = 'FS' | 'SS' | 'FF' | 'SF';
export interface PlcSequenceNode {
  id: string; stageCode: string; durationDays: number; ownerId: string;
}
export interface PlcSequenceLink {
  fromId: string; toId: string; type: PlcSequenceLinkType; lagDays: number;
}
export interface PlcWorkCalendar {
  timezone: string; workingWeekdays: number[]; holidays: string[];
}
export function assertPlcSequenceLink(
  link: PlcSequenceLink,
  nodes: PlcSequenceNode[],
  calendar: PlcWorkCalendar,
  dateConstraints: { nodeId: string; kind: 'not_before' | 'not_after'; date: string }[],
): PlcSequenceLink {
  const ids = new Set(nodes.map((n) => n.id));
  if (!ids.has(link.fromId) || !ids.has(link.toId)) {
    fail('a Sequence link joins known nodes (PLC-034)');
  }
  if (!['FS', 'SS', 'FF', 'SF'].includes(link.type)) fail('Sequence link type is FS, SS, FF or SF (PLC-034)');
  if (!Number.isFinite(link.lagDays)) fail('Sequence lag/lead is a finite number of days (PLC-034)');
  req(calendar.timezone, 'work calendar timezone');
  if (!calendar.workingWeekdays.length) fail('a work calendar names its working weekdays (PLC-034)');
  for (const node of nodes) {
    req(node.stageCode, `stage of Sequence node ${node.id}`);
    if (!(node.durationDays >= 0)) fail(`Sequence node ${node.id} duration is never negative (PLC-034)`);
  }
  for (const constraint of dateConstraints) {
    if (!ids.has(constraint.nodeId)) fail('a date constraint names a known node (PLC-034)');
    iso(constraint.date, 'date constraint');
  }
  return link;
}
/** Earliest start day offset the link imposes on its successor. */
export function plcSequenceEarliestStart(
  link: PlcSequenceLink,
  predecessor: { startDay: number; durationDays: number },
  successorDurationDays: number,
): number {
  const predFinish = predecessor.startDay + predecessor.durationDays;
  switch (link.type) {
    case 'FS': return predFinish + link.lagDays;
    case 'SS': return predecessor.startDay + link.lagDays;
    case 'FF': return predFinish + link.lagDays - successorDurationDays;
    case 'SF': return predecessor.startDay + link.lagDays - successorDurationDays;
  }
}

/* PLC-035: no cycles; isolated, unreachable and ownerless are caught. */
export function validatePlcSequenceGraph(
  nodes: PlcSequenceNode[],
  links: PlcSequenceLink[],
): { isolated: string[]; unreachable: string[]; ownerlessTransitions: string[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const id of ids) { outgoing.set(id, []); incoming.set(id, 0); }
  for (const link of links) {
    if (!ids.has(link.fromId) || !ids.has(link.toId)) fail('a Sequence link joins known nodes (PLC-035)');
    outgoing.get(link.fromId)!.push(link.toId);
    incoming.set(link.toId, (incoming.get(link.toId) ?? 0) + 1);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): void => {
    if (state.get(id) === 'visiting') fail(`Sequence has no cycles; cycle at ${id} (PLC-035)`);
    if (state.get(id) === 'done') return;
    state.set(id, 'visiting');
    for (const next of outgoing.get(id) ?? []) visit(next);
    state.set(id, 'done');
  };
  for (const id of ids) visit(id);
  const connected = new Set<string>();
  for (const link of links) { connected.add(link.fromId); connected.add(link.toId); }
  const isolated = nodes.length > 1 ? nodes.filter((n) => !connected.has(n.id)).map((n) => n.id) : [];
  const reachable = new Set<string>();
  const queue = nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0 && connected.has(n.id)).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    queue.push(...(outgoing.get(id) ?? []));
  }
  const unreachable = nodes.filter((n) => connected.has(n.id) && !reachable.has(n.id)).map((n) => n.id);
  const ownerlessTransitions = nodes.filter((n) => !n.ownerId?.trim()).map((n) => n.id);
  return { isolated, unreachable, ownerlessTransitions };
}
export function assertPlcSequencePublishable(
  nodes: PlcSequenceNode[],
  links: PlcSequenceLink[],
): void {
  const report = validatePlcSequenceGraph(nodes, links);
  if (report.isolated.length) fail(`isolated Sequence nodes before approval/publishing: ${report.isolated.join(', ')} (PLC-035)`);
  if (report.unreachable.length) fail(`unreachable Sequence nodes before approval/publishing: ${report.unreachable.join(', ')} (PLC-035)`);
  if (report.ownerlessTransitions.length) fail(`ownerless Sequence transitions before approval/publishing: ${report.ownerlessTransitions.join(', ')} (PLC-035)`);
}

/* PLC-036: Baseline/Forecast/Actual separate; critical path + float. */
export interface PlcScheduleDates {
  baselineStart: string; baselineFinish: string;
  forecastStart: string; forecastFinish: string;
  actualStart: string | null; actualFinish: string | null;
  baselineEditedSilently: boolean;
}
export function assertPlcScheduleDates(d: PlcScheduleDates): PlcScheduleDates {
  iso(d.baselineStart, 'baseline start'); iso(d.baselineFinish, 'baseline finish');
  iso(d.forecastStart, 'forecast start'); iso(d.forecastFinish, 'forecast finish');
  if (d.actualStart) iso(d.actualStart, 'actual start');
  if (d.actualFinish) iso(d.actualFinish, 'actual finish');
  if (d.baselineEditedSilently) fail('Baseline is never edited silently; Forecast and Actual never overwrite it (PLC-036)');
  return d;
}
export interface PlcCriticalPathEntry {
  id: string; earliestStart: number; earliestFinish: number;
  latestStart: number; latestFinish: number; totalFloat: number;
  critical: boolean; criticalReason: string | null;
}
export function plcCriticalPath(
  nodes: PlcSequenceNode[],
  links: PlcSequenceLink[],
): PlcCriticalPathEntry[] {
  assertPlcSequencePublishable(nodes, links);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const link of links.filter((l) => l.toId === id)) visit(link.fromId);
    order.push(id);
  };
  for (const node of nodes) visit(node.id);
  const es = new Map<string, number>();
  for (const id of order) {
    const node = byId.get(id)!;
    let start = 0;
    for (const link of links.filter((l) => l.toId === id)) {
      const pred = byId.get(link.fromId)!;
      start = Math.max(start, plcSequenceEarliestStart(
        link, { startDay: es.get(link.fromId) ?? 0, durationDays: pred.durationDays }, node.durationDays,
      ));
    }
    es.set(id, start);
  }
  const projectFinish = Math.max(...nodes.map((n) => (es.get(n.id) ?? 0) + n.durationDays), 0);
  const lf = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const node = byId.get(id)!;
    const successors = links.filter((l) => l.fromId === id);
    let latestFinish = projectFinish;
    for (const link of successors) {
      const succ = byId.get(link.toId)!;
      const succLatestStart = (lf.get(link.toId) ?? projectFinish) - succ.durationDays;
      // Invert plcSequenceEarliestStart for the predecessor finish bound.
      const bound = link.type === 'FS'
        ? succLatestStart - link.lagDays
        : link.type === 'FF'
          ? (lf.get(link.toId) ?? projectFinish) - link.lagDays
          : link.type === 'SS'
            ? succLatestStart - link.lagDays + node.durationDays
            : (lf.get(link.toId) ?? projectFinish) - link.lagDays + node.durationDays;
      latestFinish = Math.min(latestFinish, bound);
    }
    lf.set(id, latestFinish);
  }
  return nodes.map((node) => {
    const earliestStart = es.get(node.id) ?? 0;
    const latestFinish = lf.get(node.id) ?? projectFinish;
    const totalFloat = latestFinish - node.durationDays - earliestStart;
    const critical = totalFloat <= 0;
    return {
      id: node.id,
      earliestStart,
      earliestFinish: earliestStart + node.durationDays,
      latestStart: latestFinish - node.durationDays,
      latestFinish,
      totalFloat,
      critical,
      criticalReason: critical
        ? 'zero total float: any delay moves the project finish'
        : null,
    };
  });
}

/* PLC-037: a governing date change previews impact before saving. */
export function assessPlcGoverningDateChange(input: {
  affectedSuccessors: string[];
  affectedMilestones: string[];
  affectedGates: string[];
  impactPreviewedBeforeSave: boolean;
  exceedsTolerance: boolean;
  materialImpact: boolean;
  approved: boolean;
}): { saveAllowed: boolean; approvalRequired: boolean } {
  if (!input.impactPreviewedBeforeSave) {
    fail('a governing date change shows successor, milestone and gate impact before saving (PLC-037)');
  }
  const approvalRequired = input.exceedsTolerance || input.materialImpact;
  return { saveAllowed: !approvalRequired || input.approved, approvalRequired };
}

/* PLC-038: Workflow draft/approve/publish separate; published fixed. */
export type PlcWorkflowState = 'draft' | 'approved_unpublished' | 'published' | 'retired';
const WORKFLOW_TRANSITIONS: Record<PlcWorkflowState, PlcWorkflowState[]> = {
  draft: ['approved_unpublished'],
  approved_unpublished: ['published', 'draft'],
  published: ['retired'],
  retired: [],
};
export function assertPlcWorkflowTransition(from: PlcWorkflowState, to: PlcWorkflowState): void {
  if (!WORKFLOW_TRANSITIONS[from].includes(to)) {
    fail(`workflow cannot move ${from} -> ${to}; draft, approval and publishing are separate (PLC-038)`);
  }
}
export function assertPlcWorkflowVersionUse(input: {
  publishedVersion: number;
  editedInPlace: boolean;
  runningInstanceVersion: number;
  migrationApproved: boolean;
  migrationReversible: boolean;
}): void {
  if (input.editedInPlace) fail('a published workflow version is fixed; edits create a new version (PLC-038)');
  if (input.runningInstanceVersion !== input.publishedVersion) {
    if (!input.migrationApproved || !input.migrationReversible) {
      fail('running instances stay on their workflow version unless an approved, reversible migration moves them (PLC-038)');
    }
  }
}

/* PLC-039: Workflow transitions are guarded; bounded loops allowed. */
export interface PlcWorkflowTransition {
  fromState: string; toState: string;
  kind: 'normal' | 'branch' | 'parallel_split' | 'parallel_join' | 'return' | 'loop';
  allowedRoles: string[]; guard: string | null;
  requiredFields: string[]; requiredEvidence: string[];
  withinLimits: boolean; maxIterations: number | null;
}
export function assertPlcWorkflowTransitionAllowed(input: {
  transition: PlcWorkflowTransition;
  currentState: string; actorRoles: string[]; guardPassed: boolean;
  presentFields: string[]; presentEvidence: string[]; iteration: number;
}): void {
  const t = input.transition;
  if (t.fromState !== input.currentState) {
    fail(`workflow transition starts from ${t.fromState}, not ${input.currentState} (PLC-039)`);
  }
  if (!t.allowedRoles.some((role) => input.actorRoles.includes(role))) {
    fail('workflow transition checks the actor role (PLC-039)');
  }
  if (t.guard && !input.guardPassed) fail(`workflow guard ${t.guard} must pass (PLC-039)`);
  for (const field of t.requiredFields) {
    if (!input.presentFields.includes(field)) fail(`workflow transition requires field ${field} (PLC-039)`);
  }
  for (const evidence of t.requiredEvidence) {
    if (!input.presentEvidence.includes(evidence)) fail(`workflow transition requires evidence ${evidence} (PLC-039)`);
  }
  if (!t.withinLimits) fail('workflow transition stays within its limits (PLC-039)');
  if (t.kind === 'loop') {
    if (!t.maxIterations || t.maxIterations < 1) {
      fail('a workflow loop is bounded; the Sequence no-cycle rule is never generalised onto Workflow (PLC-039)');
    }
    if (input.iteration > t.maxIterations) fail('workflow loop iteration bound reached (PLC-039)');
  }
}

/* PLC-040: unreachable/ownerless/loop-without-exit caught pre-publish;
 * automated actions come from an allowlist only and are audited. */
export interface PlcWorkflowGraph {
  states: string[];
  startState: string;
  endStates: string[];
  transitions: { fromState: string; toState: string; ownerRole: string | null }[];
}
export function validatePlcWorkflowGraph(graph: PlcWorkflowGraph): {
  unreachable: string[]; ownerlessTransitions: string[]; loopsWithoutExit: string[];
} {
  const reachable = new Set<string>([graph.startState]);
  const queue = [graph.startState];
  while (queue.length) {
    const state = queue.shift()!;
    for (const t of graph.transitions.filter((x) => x.fromState === state)) {
      if (!reachable.has(t.toState)) { reachable.add(t.toState); queue.push(t.toState); }
    }
  }
  const unreachable = graph.states.filter((s) => !reachable.has(s));
  const ownerlessTransitions = graph.transitions
    .filter((t) => !t.ownerRole?.trim())
    .map((t) => `${t.fromState}->${t.toState}`);
  const canReachEnd = new Set<string>(graph.endStates);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of graph.transitions) {
      if (canReachEnd.has(t.toState) && !canReachEnd.has(t.fromState)) {
        canReachEnd.add(t.fromState); grew = true;
      }
    }
  }
  const loopsWithoutExit = graph.states.filter((s) => reachable.has(s) && !canReachEnd.has(s));
  return { unreachable, ownerlessTransitions, loopsWithoutExit };
}
export function assertPlcWorkflowPublishable(graph: PlcWorkflowGraph): void {
  const report = validatePlcWorkflowGraph(graph);
  if (report.unreachable.length) fail(`unreachable workflow states before publishing: ${report.unreachable.join(', ')} (PLC-040)`);
  if (report.ownerlessTransitions.length) fail(`ownerless workflow transitions before publishing: ${report.ownerlessTransitions.join(', ')} (PLC-040)`);
  if (report.loopsWithoutExit.length) fail(`workflow states with no exit before publishing: ${report.loopsWithoutExit.join(', ')} (PLC-040)`);
}
export const PLC_WORKFLOW_AUTOMATION_ALLOWLIST = [
  'create_follow_up_task', 'send_notification', 'record_audit', 'set_field_from_rule',
] as const;
export function assertPlcWorkflowAutomation(input: {
  action: string; audited: boolean;
}): void {
  if (!(PLC_WORKFLOW_AUTOMATION_ALLOWLIST as readonly string[]).includes(input.action)) {
    fail(`automated workflow action ${input.action} is not on the allowlist (PLC-040)`);
  }
  if (!input.audited) fail('automated workflow actions are audited (PLC-040)');
}
