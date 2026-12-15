/**
 * Project Life Cycle (PLC) foundation rules — carrier #3916.
 *
 * Item-specific rule code for the PLC items that had no specific pushed
 * code of their own: PLC-002, PLC-003, PLC-006..PLC-009, PLC-011,
 * PLC-012, PLC-015..PLC-022, PLC-024, PLC-026, PLC-041, PLC-042,
 * PLC-044, PLC-045, PLC-048, PLC-049, PLC-051, PLC-054, PLC-058..
 * PLC-066 and PLC-068. The core slice in plc-core.ts (template copy,
 * settings precedence, freeze, activation, assignment) is consumed,
 * never duplicated: gate decisions stay on the merged gate engine,
 * quorum on the merged policy engine, WBS/Sequence/Workflow in #3873,
 * finance/tolerance in #3914, change/closure in #3915, risk in #3869
 * and notifications centralised in #3889. No parallel engine and no
 * second decision calculator is introduced here.
 *
 * Pure module: it decides and builds records, it writes nothing. The
 * SQL doors in this carrier enforce the same rules again server-side
 * in the following waves; no migration is added here, so no migration
 * number is claimed or collided with. AI/Ask is proposal + diff +
 * draft only; external data is governed read; no write outside the
 * system in the first release. No completion claim.
 */
import { plcFingerprint } from './plc-core';

function fail(message: string): never {
  throw new Error(`plc foundation: ${message}`);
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

/* PLC-002: fixed, separated definitions; never synonyms. */
export const PLC_CONCEPT_KINDS = {
  stage: 'time_governance_window',
  wbs: 'scope_and_deliverable_decomposition',
  task: 'executed_work',
  milestone: 'verification_point',
  gate: 'commitment_decision',
  sequence: 'time_dependencies',
  workflow: 'reusable_process',
} as const;
export type PlcConceptKind = keyof typeof PLC_CONCEPT_KINDS;
export function assertPlcConceptKind(kind: string, usedAs: string): PlcConceptKind {
  if (!(kind in PLC_CONCEPT_KINDS)) fail(`unknown PLC concept ${kind}`);
  if (kind !== usedAs) {
    fail(`${kind} (${PLC_CONCEPT_KINDS[kind as PlcConceptKind]}) is never used as ${usedAs}; PLC concepts are not synonyms (PLC-002)`);
  }
  return kind as PlcConceptKind;
}

/* PLC-003: PMI/PMBOK and PRINCE2 are adaptable practice only. */
export interface PlcPracticeReference {
  source: 'pmi_pmbok' | 'prince2' | 'telecom_template';
  label: string;
  claimsComplianceOrCertification: boolean;
  processGroupUsedAsStage: boolean;
  telecomTemplateAttributedToSource: boolean;
}
export function assertPlcPracticeReference(ref: PlcPracticeReference): PlcPracticeReference {
  req(ref.label, 'practice label');
  if (ref.claimsComplianceOrCertification) {
    fail('PMI/PMBOK and PRINCE2 are adaptable practice only; no compliance or certification is claimed (PLC-003)');
  }
  if (ref.processGroupUsedAsStage) {
    fail('process groups and PRINCE2 processes are not time stages (PLC-003)');
  }
  if (ref.source === 'telecom_template' && ref.telecomTemplateAttributedToSource) {
    fail('the telecom template is not attributed to PMI/PMBOK or PRINCE2 (PLC-003)');
  }
  return ref;
}

/* PLC-006: template states; approval and publishing are separate. */
export type PlcTemplateState =
  | 'draft' | 'in_review' | 'approved_unpublished' | 'published' | 'suspended_for_new' | 'archived';
const TEMPLATE_TRANSITIONS: Record<PlcTemplateState, PlcTemplateState[]> = {
  draft: ['in_review', 'archived'],
  in_review: ['draft', 'approved_unpublished'],
  approved_unpublished: ['published', 'draft'],
  published: ['suspended_for_new', 'archived'],
  suspended_for_new: ['published', 'archived'],
  archived: [],
};
export function assertPlcTemplateTransition(from: PlcTemplateState, to: PlcTemplateState): void {
  if (!TEMPLATE_TRANSITIONS[from].includes(to)) {
    fail(`template cannot move ${from} -> ${to}; approval and publishing are separate steps (PLC-006)`);
  }
}
export function plcTemplateSelectableForNewProject(state: PlcTemplateState): boolean {
  return state === 'published';
}

/* PLC-007: a published template is immutable; edits are a new version. */
export interface PlcTemplateVersionEdit {
  currentVersion: number;
  currentState: PlcTemplateState;
  proposedVersion: number;
  impactClass: 'editorial' | 'minor' | 'major';
  changeDescription: string;
  diffPreviewed: boolean;
  payload: unknown;
}
export function buildPlcTemplateVersion(edit: PlcTemplateVersionEdit): {
  version: number; fingerprint: string; impactClass: PlcTemplateVersionEdit['impactClass'];
} {
  req(edit.changeDescription, 'version change description');
  if (!edit.diffPreviewed) fail('a diff preview is required before publishing a new template version (PLC-007)');
  if (edit.currentState === 'published' && edit.proposedVersion === edit.currentVersion) {
    fail('a published template is never edited in place; an edit creates a new version (PLC-007)');
  }
  if (!Number.isInteger(edit.proposedVersion) || edit.proposedVersion <= edit.currentVersion) {
    fail('the new template version number is greater than the current version (PLC-007)');
  }
  return { version: edit.proposedVersion, fingerprint: plcFingerprint(edit.payload), impactClass: edit.impactClass };
}

/* PLC-008: a template carries every section that applies. */
export const PLC_TEMPLATE_SECTIONS = [
  'stages', 'gates', 'milestones', 'wbs', 'model_tasks', 'sequence', 'workflow',
  'fields', 'evidence', 'responsibilities', 'tolerance_limits', 'automation_settings',
  'notification_settings',
] as const;
export function assertPlcTemplateComplete(sections: Record<string, unknown>): string[] {
  const missing = PLC_TEMPLATE_SECTIONS.filter((s) => {
    const v = sections[s];
    return v === undefined || v === null || (Array.isArray(v) && v.length === 0);
  });
  if (missing.length) fail(`template is missing sections: ${missing.join(', ')} (PLC-008)`);
  return [...PLC_TEMPLATE_SECTIONS];
}

/* PLC-009: preview in list/timeline/tree; verified copy/import/export. */
export interface PlcTemplatePreview {
  views: ('list' | 'timeline' | 'tree')[];
  operation: 'preview' | 'copy' | 'import' | 'export';
  checksumVerified: boolean;
  autoPublish: boolean;
  autoActivate: boolean;
}
export function assertPlcTemplatePreview(p: PlcTemplatePreview): PlcTemplatePreview {
  for (const view of ['list', 'timeline', 'tree'] as const) {
    if (!p.views.includes(view)) fail(`template preview offers the ${view} view before selection (PLC-009)`);
  }
  if (p.operation !== 'preview' && !p.checksumVerified) {
    fail(`template ${p.operation} is checksum-verified before it is accepted (PLC-009)`);
  }
  if (p.autoPublish || p.autoActivate) {
    fail('copy/import/export never publishes or activates automatically (PLC-009)');
  }
  return p;
}

/* PLC-011/PLC-012: customise the project copy inside locked floors. */
export interface PlcCopyCustomisation {
  beforeApproval: boolean;
  explicitlyPermitted: boolean;
  addsOptional: string[];
  disablesOptional: string[];
  reorders: boolean;
  removesMandatory: string[];
  quorum: number;
  quorumFloor: number;
  toleranceCap: number;
  toleranceFloor: number;
  governanceFloorBreached: boolean;
}
export function assertPlcCopyCustomisation(c: PlcCopyCustomisation): void {
  if (!c.beforeApproval) fail('the project copy is customised before approval; later material change is a change request (PLC-011)');
  if (!c.explicitlyPermitted) fail('copy customisation needs explicit permission (PLC-011)');
  if (c.removesMandatory.length) {
    fail(`a mandatory stage, gate or evidence item is never deleted from the project copy: ${c.removesMandatory.join(', ')} (PLC-012)`);
  }
  if (c.quorum < c.quorumFloor) fail('quorum is never lowered below the locked floor (PLC-012)');
  if (c.toleranceCap < c.toleranceFloor) fail('a tolerance limit is never lowered below the locked minimum (PLC-012)');
  if (c.governanceFloorBreached) fail('no governance constraint is lowered below its locked minimum (PLC-012)');
}

/* PLC-015: optional migration to a newer template version, atomic. */
export interface PlcVersionMigration {
  previewedImpact: boolean;
  approved: boolean;
  elementMapping: { from: string; to: string }[];
  unmappedElements: string[];
  previousVersionRetained: boolean;
  revalidated: boolean;
}
export function planPlcVersionMigration(m: PlcVersionMigration): { apply: 'all'; steps: string[] } {
  if (!m.previewedImpact) fail('migration to a newer template version previews impact first (PLC-015)');
  if (!m.approved) fail('migration to a newer template version is approved before it applies (PLC-015)');
  if (m.unmappedElements.length) {
    fail(`every element is mapped explicitly before migration; unmapped: ${m.unmappedElements.join(', ')} (PLC-015)`);
  }
  if (!m.previousVersionRetained) fail('the previous template version is retained after migration (PLC-015)');
  if (!m.revalidated) fail('migration revalidates; a failed validation stops everything, never a half migration (PLC-015)');
  return { apply: 'all', steps: m.elementMapping.map((e) => `${e.from}->${e.to}`) };
}

/* PLC-016: sites/waves/packages follow the one project plan. */
export interface PlcPlanScopeUnit {
  kind: 'site' | 'wave' | 'package';
  projectId: string;
  planProjectId: string;
  hasParallelLifecycle: boolean;
  progressDiffersWithinStage: boolean;
  settingsAllowDivergentProgress: boolean;
  gatesRespected: boolean;
}
export function assertPlcPlanScopeUnit(u: PlcPlanScopeUnit): void {
  if (u.projectId !== u.planProjectId) fail(`a ${u.kind} follows its own project plan (PLC-016)`);
  if (u.hasParallelLifecycle) fail(`a ${u.kind} never runs a parallel life cycle beside the project plan (PLC-016)`);
  if (u.progressDiffersWithinStage && !(u.settingsAllowDivergentProgress && u.gatesRespected)) {
    fail('divergent site/package progress inside a stage follows settings and respects gates (PLC-016)');
  }
}

/* PLC-017: every stage is fully defined. */
export interface PlcStageDefinition {
  objective: string; ownerRole: string; inputs: string[]; outputs: string[];
  entryConditions: string[]; exitConditions: string[]; evidence: string[];
  gateKey: string; fields: string[]; toleranceLimits: Record<string, number>;
  indicators: string[]; responsibilities: string[];
}
export function assertPlcStageDefinition(s: PlcStageDefinition): PlcStageDefinition {
  req(s.objective, 'stage objective'); req(s.ownerRole, 'stage owner'); req(s.gateKey, 'stage gate');
  const lists: [string, string[]][] = [
    ['inputs', s.inputs], ['outputs', s.outputs], ['entry conditions', s.entryConditions],
    ['exit conditions', s.exitConditions], ['evidence', s.evidence], ['fields', s.fields],
    ['indicators', s.indicators], ['responsibilities', s.responsibilities],
  ];
  for (const [label, list] of lists) if (!list.length) fail(`a stage defines its ${label} (PLC-017)`);
  if (!Object.keys(s.toleranceLimits).length) fail('a stage defines its tolerance limits (PLC-017)');
  return s;
}

/* PLC-018: stage states and governed, audited transitions. */
export type PlcStageState =
  | 'not_started' | 'ready' | 'in_progress' | 'awaiting_gate' | 'returned'
  | 'completed' | 'waived' | 'cancelled_by_decision';
const STAGE_TRANSITIONS: Record<PlcStageState, PlcStageState[]> = {
  not_started: ['ready', 'waived', 'cancelled_by_decision'],
  ready: ['in_progress', 'waived', 'cancelled_by_decision'],
  in_progress: ['awaiting_gate', 'cancelled_by_decision'],
  awaiting_gate: ['completed', 'returned', 'cancelled_by_decision'],
  returned: ['in_progress', 'cancelled_by_decision'],
  completed: ['returned'],
  waived: [],
  cancelled_by_decision: [],
};
export function assertPlcStageTransition(input: {
  from: PlcStageState; to: PlcStageState; serverValidated: boolean; audited: boolean;
  decisionRecorded?: boolean;
}): void {
  if (!STAGE_TRANSITIONS[input.from].includes(input.to)) {
    fail(`stage cannot move ${input.from} -> ${input.to} (PLC-018)`);
  }
  if (!input.serverValidated || !input.audited) {
    fail('stage transitions are server-governed and audited (PLC-018)');
  }
  if ((input.to === 'waived' || input.to === 'cancelled_by_decision') && !input.decisionRecorded) {
    fail(`a stage is ${input.to} only by a recorded decision (PLC-018)`);
  }
}

/* PLC-019: overlap/repeat/skip; waiver is reasoned, scoped, expiring. */
export interface PlcStageFlexibility {
  mode: 'overlap' | 'repeat' | 'skip';
  projectTypeAllows: boolean;
  gatesRespected: boolean;
  mandatory: boolean;
  safetyOrMandatoryAcceptance: boolean;
  waiver?: { reason: string; scope: string; expiresAt: string };
  now: string;
}
export function assertPlcStageFlexibility(f: PlcStageFlexibility): void {
  if (!f.projectTypeAllows) fail(`stage ${f.mode} follows the project type settings (PLC-019)`);
  if (!f.gatesRespected) fail(`stage ${f.mode} respects the gates (PLC-019)`);
  if (f.mode === 'skip') {
    if (f.safetyOrMandatoryAcceptance) fail('safety and mandatory acceptance are never skipped (PLC-019)');
    if (f.mandatory && !f.waiver) fail('skipping an optional stage only; a mandatory stage needs a waiver (PLC-019)');
    if (f.waiver) {
      req(f.waiver.reason, 'waiver reason'); req(f.waiver.scope, 'waiver scope');
      if (iso(f.waiver.expiresAt, 'waiver expiry') <= iso(f.now, 'now')) {
        fail('a skip waiver is limited in scope and duration and has not expired (PLC-019)');
      }
    }
  }
}

/* PLC-020: start/close/reopen a stage on server checks, history kept. */
export interface PlcStageAction {
  action: 'start' | 'close' | 'reopen';
  evidenceComplete: boolean;
  milestonesVerified: boolean;
  governingTasksComplete: boolean;
  decisionRecorded: boolean;
  actorCurrentlyAuthorised: boolean;
  historyPreserved: boolean;
  reason?: string;
}
export function assertPlcStageAction(a: PlcStageAction): void {
  if (!a.actorCurrentlyAuthorised) fail('stage action checks current permission server-side (PLC-020)');
  if (!a.historyPreserved) fail('stage action preserves the previous history (PLC-020)');
  if (a.action === 'close' && !(a.evidenceComplete && a.milestonesVerified && a.governingTasksComplete && a.decisionRecorded)) {
    fail('closing a stage verifies evidence, milestones, governing tasks and the decision (PLC-020)');
  }
  if (a.action === 'start' && !a.evidenceComplete) fail('starting a stage verifies its entry evidence (PLC-020)');
  if (a.action === 'reopen') {
    req(a.reason, 'stage reopen reason');
    if (!a.decisionRecorded) fail('reopening a stage is by recorded decision (PLC-020)');
  }
}

/* PLC-021: every gate is fully defined; decision/quorum consumed. */
export const PLC_GATE_OPTIONS = [
  'pass', 'conditional_pass', 'defer', 'return', 'reject', 'stop', 'cancel',
] as const;
export type PlcGateOption = (typeof PLC_GATE_OPTIONS)[number];
export interface PlcGateDefinition {
  purpose: string; ownerRole: string; criteria: string[]; evidence: string[];
  toleranceLimits: Record<string, number>; quorumPolicyRef: string;
  deadlineHours: number; options: PlcGateOption[]; decisionEngineRef: string;
}
export function assertPlcGateDefinition(g: PlcGateDefinition): PlcGateDefinition {
  req(g.purpose, 'gate purpose'); req(g.ownerRole, 'gate owner');
  req(g.quorumPolicyRef, 'gate quorum policy reference (consumed, not recalculated)');
  req(g.decisionEngineRef, 'gate decision engine reference (consumed, not recalculated)');
  if (!g.criteria.length || !g.evidence.length) fail('a gate defines criteria and evidence (PLC-021)');
  if (!Object.keys(g.toleranceLimits).length) fail('a gate defines tolerance limits (PLC-021)');
  if (!(g.deadlineHours > 0)) fail('a gate defines a positive deadline (PLC-021)');
  for (const option of PLC_GATE_OPTIONS) {
    if (!g.options.includes(option)) fail(`a gate offers the ${option} option (PLC-021)`);
  }
  return g;
}

/* PLC-022: conditional pass spawns owned, dated, evidenced follow-ups. */
export interface PlcGateCondition {
  text: string; ownerId: string; dueAt: string; closureEvidence: string; closed: boolean;
}
export function conditionalPassFollowUps(conditions: PlcGateCondition[]): {
  tasks: { title: string; ownerId: string; dueAt: string; closureEvidence: string }[];
  openConditionsVisibleAtNextGate: string[];
} {
  if (!conditions.length) fail('a conditional pass names its conditions (PLC-022)');
  for (const c of conditions) {
    req(c.text, 'gate condition'); req(c.ownerId, 'condition owner');
    req(c.closureEvidence, 'condition closure evidence'); iso(c.dueAt, 'condition due date');
  }
  return {
    tasks: conditions.filter((c) => !c.closed).map((c) => ({
      title: c.text, ownerId: c.ownerId, dueAt: c.dueAt, closureEvidence: c.closureEvidence,
    })),
    openConditionsVisibleAtNextGate: conditions.filter((c) => !c.closed).map((c) => c.text),
  };
}

/* PLC-024: missing evidence / forecast breach stops and escalates. */
export function assessPlcTransitionReadiness(input: {
  missingEvidence: string[];
  forecastToleranceBreach: boolean;
  silenceOrTimeoutClaimedAsApproval: boolean;
}): { allowed: boolean; escalate: boolean; reasons: string[] } {
  if (input.silenceOrTimeoutClaimedAsApproval) {
    fail('silence and deadline expiry are never approval (PLC-024)');
  }
  const reasons = [
    ...input.missingEvidence.map((e) => `missing evidence: ${e}`),
    ...(input.forecastToleranceBreach ? ['forecast tolerance breach'] : []),
  ];
  return { allowed: reasons.length === 0, escalate: reasons.length > 0, reasons };
}

/* PLC-026: a gate decision opens/closes by definition; effects are
 * recorded and compensated by a new decision, never by deletion. */
export interface PlcGateEffect {
  target: 'stage' | 'package' | 'budget' | 'task';
  targetId: string; effect: 'open' | 'close'; recorded: boolean;
}
export function assertPlcGateEffects(input: {
  option: PlcGateOption;
  definedEffects: PlcGateEffect[];
  appliedEffects: PlcGateEffect[];
  compensation?: { byNewDecision: boolean; deletesOriginalDecision: boolean };
}): void {
  const key = (e: PlcGateEffect) => `${e.target}:${e.targetId}:${e.effect}`;
  const defined = new Set(input.definedEffects.map(key));
  for (const e of input.appliedEffects) {
    if (!defined.has(key(e))) fail(`gate effect ${key(e)} is not in the gate definition (PLC-026)`);
    if (!e.recorded) fail(`gate effect ${key(e)} is recorded (PLC-026)`);
  }
  if (input.compensation) {
    if (!input.compensation.byNewDecision || input.compensation.deletesOriginalDecision) {
      fail('a gate effect is compensated by a new decision, never by deleting a decision (PLC-026)');
    }
  }
}

/* PLC-041: one project record, one creation screen, idempotent draft. */
export function openOrResumePlcProjectDraft(input: {
  idempotencyKey: string;
  existingDraftId: string | null;
  newDraftId: string;
  acceptedRequestId: string;
  draftRequestId: string | null;
}): { draftId: string; created: boolean } {
  req(input.idempotencyKey, 'idempotency key'); req(input.acceptedRequestId, 'accepted request id');
  if (input.existingDraftId) {
    if (input.draftRequestId !== input.acceptedRequestId) {
      fail('an accepted request opens or resumes its own project draft, never another (PLC-041)');
    }
    return { draftId: input.existingDraftId, created: false };
  }
  req(input.newDraftId, 'new draft id');
  return { draftId: input.newDraftId, created: true };
}

/* PLC-042: visible creation steps, same on web and mobile. */
export const PLC_CREATION_STEPS = [
  'identity_and_context', 'lifecycle_and_template', 'scope_and_wbs',
  'responsibilities', 'dates_and_budget_when_required', 'review_and_submit',
] as const;
export function assertPlcCreationSteps(input: {
  completedSteps: string[]; surface: 'web' | 'mobile';
  datesAndBudgetRequired: boolean;
}): string[] {
  const required = PLC_CREATION_STEPS.filter(
    (s) => s !== 'dates_and_budget_when_required' || input.datesAndBudgetRequired,
  );
  const missing = required.filter((s) => !input.completedSteps.includes(s));
  if (missing.length) {
    fail(`creation steps incomplete on ${input.surface}: ${missing.join(', ')} (PLC-042)`);
  }
  return [...required];
}

/* PLC-044: staged fields by type and policy, or a recorded waiver. */
export interface PlcStagedFieldRequirement {
  field: 'identity' | 'owner' | 'scope' | 'contract' | 'dates' | 'budget' | 'sequence';
  phase: 'first' | 'before_submit' | 'when_policy_requires';
  present: boolean;
  policyRequires: boolean;
  explicitWaiverRecorded: boolean;
}
export function assertPlcStagedFields(fields: PlcStagedFieldRequirement[]): void {
  for (const f of fields) {
    const requiredNow = f.phase !== 'when_policy_requires' || f.policyRequires;
    if (requiredNow && !f.present && !f.explicitWaiverRecorded) {
      fail(`${f.field} is required ${f.phase.replace(/_/g, ' ')} or explicitly waived and recorded (PLC-044)`);
    }
  }
}

/* PLC-045: manual creation never bypasses a mandatory intake gate. */
export function assertPlcManualCreation(input: {
  intakeGateMandatory: boolean;
  intakeGatePassed: boolean;
  requestAccepted: boolean;
  claimedProjectApproved: boolean;
  claimedProjectActivated: boolean;
}): void {
  if (input.intakeGateMandatory && !input.intakeGatePassed) {
    fail('manual creation never bypasses a mandatory intake gate (PLC-045)');
  }
  if (input.requestAccepted && (input.claimedProjectApproved || input.claimedProjectActivated)) {
    fail('accepting a request is neither project approval nor activation (PLC-045)');
  }
}

/* PLC-048: project states; every transition by decision, reason, audit. */
export type PlcProjectLifecycleState =
  | 'draft' | 'in_review' | 'returned' | 'approved_not_activated' | 'activated'
  | 'on_hold' | 'cancelled' | 'closed' | 'benefits_follow_up';
const PROJECT_TRANSITIONS: Record<PlcProjectLifecycleState, PlcProjectLifecycleState[]> = {
  draft: ['in_review', 'cancelled'],
  in_review: ['returned', 'approved_not_activated', 'cancelled'],
  returned: ['draft', 'in_review', 'cancelled'],
  approved_not_activated: ['activated', 'on_hold', 'cancelled'],
  activated: ['on_hold', 'cancelled', 'closed'],
  on_hold: ['activated', 'cancelled', 'closed'],
  cancelled: [],
  closed: ['benefits_follow_up'],
  benefits_follow_up: [],
};
export function assertPlcProjectTransition(input: {
  from: PlcProjectLifecycleState; to: PlcProjectLifecycleState;
  decisionRecorded: boolean; reason: string; audited: boolean;
}): void {
  if (!PROJECT_TRANSITIONS[input.from].includes(input.to)) {
    fail(`project cannot move ${input.from} -> ${input.to} (PLC-048)`);
  }
  req(input.reason, 'project transition reason');
  if (!input.decisionRecorded || !input.audited) {
    fail('every project transition is by decision, with a reason and an audit row (PLC-048)');
  }
}

/* PLC-049: hold/cancel/reopen by decision with impact, history kept. */
export interface PlcProjectHoldCancel {
  action: 'hold' | 'cancel' | 'reopen';
  decisionRecorded: boolean; reason: string;
  impactAssessed: ('tasks' | 'gates' | 'commitments' | 'contracts' | 'resources')[];
  deletesHistoryOrDecisions: boolean;
}
export function assertPlcProjectHoldCancel(input: PlcProjectHoldCancel): void {
  req(input.reason, `${input.action} reason`);
  if (!input.decisionRecorded) fail(`project ${input.action} is by recorded decision (PLC-049)`);
  for (const area of ['tasks', 'gates', 'commitments', 'contracts', 'resources'] as const) {
    if (!input.impactAssessed.includes(area)) {
      fail(`project ${input.action} assesses impact on ${area} (PLC-049)`);
    }
  }
  if (input.deletesHistoryOrDecisions) {
    fail('hold, cancel and reopen never delete history or decisions (PLC-049)');
  }
}

/* PLC-051: every setting is fully defined. */
export interface PlcSettingDefinition {
  key: string; defaultValue: unknown; overrideAllowed: boolean;
  lockedAbove: boolean; minimum: number | null; maximum: number | null;
  effectiveFrom: string; changeOwnerRole: string; version: number; changeReason: string;
}
export function assertPlcSettingDefinition(s: PlcSettingDefinition): PlcSettingDefinition {
  req(s.key, 'setting key'); req(s.changeOwnerRole, 'setting change owner');
  req(s.changeReason, 'setting change reason'); iso(s.effectiveFrom, 'setting effective date');
  if (s.defaultValue === undefined) fail(`setting ${s.key} has a safe default (PLC-051)`);
  if (s.minimum !== null && s.maximum !== null && s.minimum > s.maximum) {
    fail(`setting ${s.key} minimum never exceeds its maximum (PLC-051)`);
  }
  if (typeof s.defaultValue === 'number') {
    if (s.minimum !== null && s.defaultValue < s.minimum) fail(`setting ${s.key} default is within its bounds (PLC-051)`);
    if (s.maximum !== null && s.defaultValue > s.maximum) fail(`setting ${s.key} default is within its bounds (PLC-051)`);
  }
  if (!Number.isInteger(s.version) || s.version < 1) fail(`setting ${s.key} carries a version (PLC-051)`);
  return s;
}

/* PLC-054: a material setting change is previewed and explicit. */
export function planPlcMaterialSettingChange(input: {
  affectedPreviewed: boolean;
  diffPreviewed: boolean;
  application: 'new_only' | 'approved_migration' | 'silent' | 'silent_retroactive';
  migrationApproved?: boolean;
}): { application: 'new_only' | 'approved_migration' } {
  if (!input.affectedPreviewed || !input.diffPreviewed) {
    fail('a material setting change previews affected records and diffs first (PLC-054)');
  }
  if (input.application === 'silent' || input.application === 'silent_retroactive') {
    fail('there is no silent third option and no silent retroactive effect (PLC-054)');
  }
  if (input.application === 'approved_migration' && !input.migrationApproved) {
    fail('applying a material setting change to existing records is an approved migration (PLC-054)');
  }
  return { application: input.application };
}

/* PLC-058: field definitions per stage/package/record type. */
export interface PlcFieldDefinition {
  scope: 'stage' | 'package' | 'record_type';
  key: string; type: 'text' | 'number' | 'date' | 'money' | 'choice' | 'boolean';
  unit: string | null; currency: string | null;
  requirement: 'always' | 'optional' | 'conditional';
  condition: string | null; allowedValues: string[];
  minimum: number | null; maximum: number | null;
  labelAr: string; labelEn: string;
  sensitivity: 'public' | 'internal' | 'confidential' | 'restricted';
}
export function assertPlcFieldDefinition(f: PlcFieldDefinition): PlcFieldDefinition {
  req(f.key, 'field key'); req(f.labelAr, 'field Arabic label'); req(f.labelEn, 'field English label');
  if (f.type === 'money' && !f.currency) fail(`money field ${f.key} names its currency (PLC-058)`);
  if (f.type === 'number' && f.unit === null) fail(`numeric field ${f.key} names its unit or none explicitly (PLC-058)`);
  if (f.type === 'choice' && !f.allowedValues.length) fail(`choice field ${f.key} lists its values (PLC-058)`);
  if (f.requirement === 'conditional' && !f.condition) {
    fail(`conditional field ${f.key} states its condition (PLC-058)`);
  }
  if (f.minimum !== null && f.maximum !== null && f.minimum > f.maximum) {
    fail(`field ${f.key} bounds are consistent (PLC-058)`);
  }
  return f;
}

/* PLC-059: requirement modes with a visible reason; consistency checks. */
export function assessPlcFieldRequirement(input: {
  requirement: 'always' | 'optional' | 'conditional';
  conditionMet: boolean;
  valuePresent: boolean;
  reasonShown: boolean;
  serverValidated: boolean;
  uiValidated: boolean;
  consistent: { dates: boolean; budgets: boolean; stages: boolean; dependencies: boolean };
}): { required: boolean; satisfied: boolean } {
  const required = input.requirement === 'always' || (input.requirement === 'conditional' && input.conditionMet);
  if (required && !input.reasonShown) fail('a required field shows why it is required (PLC-059)');
  if (!input.serverValidated || !input.uiValidated) {
    fail('field validation runs server-side and in the UI (PLC-059)');
  }
  for (const [area, ok] of Object.entries(input.consistent)) {
    if (!ok) fail(`${area} consistency is checked before acceptance (PLC-059)`);
  }
  return { required, satisfied: !required || input.valuePresent };
}

/* PLC-060: defined evidence; expired or stale never satisfies. */
export type PlcEvidenceKind =
  | 'document' | 'photo' | 'measurement' | 'minutes' | 'signature' | 'record_link' | 'attestation';
export interface PlcEvidenceItem {
  kind: PlcEvidenceKind; ownerId: string; datedAt: string; version: number;
  verified: boolean; expiresAt: string | null; superseded: boolean;
}
export function plcEvidenceSatisfies(item: PlcEvidenceItem, now: string): boolean {
  req(item.ownerId, 'evidence owner'); iso(item.datedAt, 'evidence date');
  if (!Number.isInteger(item.version) || item.version < 1) fail('evidence carries a version (PLC-060)');
  if (!item.verified || item.superseded) return false;
  if (item.expiresAt && iso(item.expiresAt, 'evidence expiry') <= iso(now, 'now')) return false;
  return true;
}

/* PLC-061: one gap list, a direct link and a closure owner per gap. */
export interface PlcGap {
  kind: 'field' | 'evidence' | 'responsibility' | 'dependency' | 'readiness';
  label: string; directLink: string; closureOwnerId: string;
}
export function buildPlcGapList(gaps: PlcGap[]): PlcGap[] {
  for (const gap of gaps) {
    req(gap.label, 'gap label');
    if (!gap.directLink.startsWith('/')) fail(`gap "${gap.label}" carries a direct link (PLC-061)`);
    req(gap.closureOwnerId, 'gap closure owner');
  }
  return [...gaps].sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
}

/* PLC-062: sensitive fields are tagged and masked per surface. */
export const PLC_MASKING_SURFACES = [
  'ui', 'search', 'export', 'notification', 'ai', 'external',
] as const;
export type PlcMaskingSurface = (typeof PLC_MASKING_SURFACES)[number];
export function plcFieldVisibleOnSurface(input: {
  sensitivity: PlcFieldDefinition['sensitivity'];
  surface: PlcMaskingSurface;
  actorPermitted: boolean;
}): 'value' | 'masked' {
  if (input.sensitivity === 'public') return 'value';
  if (input.sensitivity === 'internal') return input.surface === 'external' && !input.actorPermitted ? 'masked' : 'value';
  return input.actorPermitted ? 'value' : 'masked';
}

/* PLC-063: responsibility matrix; exactly one accountable. */
export interface PlcResponsibilityMatrix {
  scope: 'project' | 'stage' | 'gate' | 'package' | 'record_type';
  responsible: string[]; accountable: string[]; consulted: string[];
  informed: string[]; reviewers: string[]; approvers: string[];
}
export function assertPlcResponsibilityMatrix(m: PlcResponsibilityMatrix): void {
  if (m.accountable.length !== 1) {
    fail(`exactly one accountable owner per ${m.scope}; found ${m.accountable.length} (PLC-063)`);
  }
  if (!m.responsible.length) fail(`a ${m.scope} matrix names who executes (PLC-063)`);
  if (!m.reviewers.length || !m.approvers.length) {
    fail(`a ${m.scope} matrix names reviewers and approvers (PLC-063)`);
  }
}

/* PLC-064: quorum, majority, veto, abstention, absence; separation. */
export interface PlcDecisionVote {
  voterId: string; vote: 'approve' | 'reject' | 'abstain' | 'veto'; present: boolean;
}
export function assessPlcDecision(input: {
  votes: PlcDecisionVote[];
  quorum: number;
  vetoAllowed: boolean;
  creatorId: string; approverIds: string[]; executorIds: string[];
  verifierIds: string[]; exceptionRequesterId: string | null; exceptionGranterId: string | null;
}): { decided: boolean; approved: boolean; present: number; approvals: number } {
  const present = input.votes.filter((v) => v.present);
  const approvals = present.filter((v) => v.vote === 'approve').length;
  const rejections = present.filter((v) => v.vote === 'reject').length;
  const vetoed = present.some((v) => v.vote === 'veto');
  if (vetoed && !input.vetoAllowed) fail('a veto counts only where the policy grants one (PLC-064)');
  if (input.approverIds.includes(input.creatorId)) {
    fail('creator and approver are separated (PLC-064)');
  }
  for (const id of input.executorIds) {
    if (input.verifierIds.includes(id)) fail('executor and verifier are separated (PLC-064)');
  }
  if (
    input.exceptionRequesterId && input.exceptionGranterId &&
    input.exceptionRequesterId === input.exceptionGranterId
  ) {
    fail('exception requester and granter are separated (PLC-064)');
  }
  const decided = present.length >= input.quorum;
  return {
    decided,
    approved: decided && !vetoed && approvals > rejections,
    present: present.length,
    approvals,
  };
}

/* PLC-065: conflict of interest, recusal, bounded delegation. */
export interface PlcDelegation {
  delegateId: string; scope: string; decisionKinds: string[];
  expiresAt: string; cap: number; subDelegationExplicitlyAllowed: boolean;
  isSubDelegation: boolean;
}
export function assertPlcDelegation(input: {
  voterId: string; hasConflictOfInterest: boolean; alternateId: string | null;
  delegation: PlcDelegation; now: string;
}): void {
  if (input.hasConflictOfInterest) {
    if (!input.alternateId || input.alternateId === input.voterId) {
      fail('a conflict of interest blocks the vote and calls an alternate (PLC-065)');
    }
  }
  const d = input.delegation;
  req(d.delegateId, 'delegate'); req(d.scope, 'delegation scope');
  if (!d.decisionKinds.length) fail('delegation names the decision kinds it covers (PLC-065)');
  if (!(d.cap >= 0)) fail('delegation carries a cap (PLC-065)');
  if (iso(d.expiresAt, 'delegation expiry') <= iso(input.now, 'now')) {
    fail('delegation is bounded in duration and has not expired (PLC-065)');
  }
  if (d.isSubDelegation && !d.subDelegationExplicitlyAllowed) {
    fail('no second delegation without explicit permission (PLC-065)');
  }
}

/* PLC-066: alternates, pre-set or on absence, scoped visibility. */
export function activatePlcAlternate(input: {
  alternateId: string | null;
  activation: 'manual' | 'automatic_by_setting';
  principalAbsent: boolean;
  settingAllowsAutomatic: boolean;
  scope: string; expiresAt: string; now: string;
  visibleRecordIds: string[]; neededRecordIds: string[];
}): { alternateId: string; visibleRecordIds: string[] } {
  const alternateId = input.alternateId;
  if (!alternateId) fail('an alternate is pre-set or named on absence (PLC-066)');
  if (!input.principalAbsent) fail('an alternate activates on absence, not beside the principal (PLC-066)');
  if (input.activation === 'automatic_by_setting' && !input.settingAllowsAutomatic) {
    fail('automatic alternate activation follows the setting (PLC-066)');
  }
  req(input.scope, 'alternate scope');
  if (iso(input.expiresAt, 'alternate expiry') <= iso(input.now, 'now')) {
    fail('an alternate is bounded in scope and duration (PLC-066)');
  }
  const needed = new Set(input.neededRecordIds);
  const visible = input.visibleRecordIds.filter((id) => needed.has(id));
  if (visible.length !== input.visibleRecordIds.length) {
    fail('an alternate sees only what their decision needs, inside scope and duration (PLC-066)');
  }
  return { alternateId, visibleRecordIds: visible };
}

/* PLC-068: graded escalation; expiry escalates, never approves. */
export const PLC_ESCALATION_LADDER = [
  'reminder', 'alternate', 'higher_authority', 'committee_or_portfolio_owner',
] as const;
export type PlcEscalationStep = (typeof PLC_ESCALATION_LADDER)[number];
export function nextPlcEscalation(input: {
  current: PlcEscalationStep | null;
  deadlineExpired: boolean;
  reason: string;
  claimedApprovalByExpiry: boolean;
}): PlcEscalationStep | null {
  if (input.claimedApprovalByExpiry) fail('deadline expiry escalates; it never approves (PLC-068)');
  if (!input.deadlineExpired) return input.current;
  req(input.reason, 'escalation reason');
  const index = input.current === null ? -1 : PLC_ESCALATION_LADDER.indexOf(input.current);
  return PLC_ESCALATION_LADDER[Math.min(index + 1, PLC_ESCALATION_LADDER.length - 1)] ?? null;
}
