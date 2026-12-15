import { plcFingerprint } from './plc-core';

/**
 * Requirement traceability, generated charter and handover/closure in PLC
 * context (carrier #3916, the PLC core owner). Topics: 1 traceability
 * (PLC-029/072/076/077), 3 operations handover and closure (PLC-005/022/
 * 025/048), 4 generated charter view (PLC-023/044/073), 5 tailoring
 * (PLC-007/010-015, already in plc-foundation-rules/plc-template-wiring),
 * 6 configuration management (conditional candidate: proven covered by
 * pinned template/document/settings/baseline versions, so no new engine
 * and no new count; the pinned set is exposed here as one configuration
 * baseline snapshot), 10 official templates in PLC context only
 * (plc-template-wiring catalogue).
 *
 * One owner per concern, no parallel engine: WBS/Sequence stay in #3873,
 * change control and closure decisions stay in #3915, documents/contracts/
 * finance stay with their owners (PLC-077), notifications go through the
 * unified centre, permissions through the real module.action grid, and
 * AI/Ask only reads and proposes. This module is the typed chain and its
 * guards; persisted runs go through the existing plc28 record doors with
 * hierarchical settings, links, events, audit and the trigger tick.
 */
const fail = (message: string): never => { throw new Error(`plc trace: ${message}`); };
const req = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) fail(`${field} is required`);
  return (value as string).trim();
};

export const PLC_TRACE_TOPICS = {
  '1-requirement-traceability': { items: ['PLC-029', 'PLC-072', 'PLC-076', 'PLC-077'], owner: '#3916 plc-requirement-trace (WBS #3873, change #3915 consumed)' },
  '3-handover-closure': { items: ['PLC-005', 'PLC-022', 'PLC-025', 'PLC-048'], owner: '#3916 plc-requirement-trace (closure decision #3915 consumed)' },
  '4-generated-charter': { items: ['PLC-023', 'PLC-044', 'PLC-073'], owner: '#3916 plc-requirement-trace (frozen decision pack PLC-023)' },
  '5-tailoring': { items: ['PLC-007', 'PLC-010', 'PLC-011', 'PLC-012', 'PLC-013', 'PLC-014', 'PLC-015'], owner: '#3916 plc-foundation-rules + plc-template-wiring' },
  '6-configuration-management': { items: ['PLC-007', 'PLC-014', 'PLC-072', 'PLC-077'], owner: 'existing pinned versions; candidate deleted, no new count' },
  '10-official-templates-plc-context': { items: ['PLC-004', 'PLC-006', 'PLC-008'], owner: '#3916 plc-template-wiring catalogue' },
} as const;

/** Hierarchical settings (global -> tenant -> project -> role -> user via
 * the plc28 settings doors). Locked keys can never be relaxed by a lower
 * layer: old-version evidence never counts for a new version, operational
 * go-live never substitutes for technical acceptance, and silence or
 * deadline expiry is never acceptance. */
export interface PlcTraceSettings {
  enabled: boolean;
  requireApprovedRequirement: boolean;
  requireStageGateWbsTask: boolean;
  requireVerifiedEvidence: boolean;
  requireAcceptanceDecision: boolean;
  evidenceReReviewDays: number;
  handoverRequiresOperationsOwner: boolean;
  closureRequiresBenefitsFollowUp: boolean;
  charterGeneratedOnly: boolean;
  notificationChannels: string[];
  mobileEvidenceCapture: boolean;
  aiAskReadOnlyProposal: boolean;
}
export const PLC_TRACE_SETTINGS_DEFAULTS: PlcTraceSettings = {
  enabled: true,
  requireApprovedRequirement: true,
  requireStageGateWbsTask: true,
  requireVerifiedEvidence: true,
  requireAcceptanceDecision: true,
  evidenceReReviewDays: 14,
  handoverRequiresOperationsOwner: true,
  closureRequiresBenefitsFollowUp: true,
  charterGeneratedOnly: true,
  notificationChannels: ['in_app', 'email'],
  mobileEvidenceCapture: true,
  aiAskReadOnlyProposal: true,
};
export const PLC_TRACE_LOCKED = {
  oldVersionEvidenceCountsForNewVersion: false,
  oldAcceptanceCountsForNewVersion: false,
  goLiveSubstitutesTechnicalAcceptance: false,
  silenceOrExpiryIsAcceptance: false,
  charterEditableInPlace: false,
  aiAskApprovesOrDecides: false,
  mobileApprovesGateOrClosure: false,
} as const;
export function plcTraceSettingsFromStored(stored: Record<string, unknown> | undefined): PlcTraceSettings & typeof PLC_TRACE_LOCKED {
  const s = { ...PLC_TRACE_SETTINGS_DEFAULTS, ...(stored ?? {}) } as PlcTraceSettings;
  if (!s.enabled) fail('requirement traceability is disabled by stored settings');
  if (!(s.evidenceReReviewDays > 0)) fail('evidenceReReviewDays must be positive');
  return { ...s, ...PLC_TRACE_LOCKED };
}

export interface PlcTraceEvidence {
  id: string;
  kind: 'test' | 'document' | 'inspection' | 'record';
  /** Requirement version this evidence was produced against. */
  requirementVersion: number;
  /** Pinned document/record version (PLC-077: approval pins a version). */
  pinnedVersion: number;
  status: 'verified' | 'pending' | 'failed' | 'expired';
}
export interface PlcAcceptanceDecision {
  id: string;
  requirementVersion: number;
  verdict: 'accepted' | 'accepted_with_conditions' | 'rejected';
  deciderId: string;
  decidedAt: string;
}
export interface PlcRequirementTrace {
  projectId: string;
  requirementId: string;
  requirementCode: string;
  /** Current approved requirement version. */
  version: number;
  approved: boolean;
  approvalDecisionId?: string;
  stageCode?: string;
  gateKey?: string;
  /** WBS package code, owned by #3873 (PLC-029: one stage, one package). */
  wbsPackageCode?: string;
  taskIds?: string[];
  evidence?: PlcTraceEvidence[];
  acceptanceDecision?: PlcAcceptanceDecision | null;
  /** Change request that produced this version, owned by #3915 (PLC-072). */
  changeRequestId?: string;
  /** Pinned configuration baseline: template, settings, document and
   * baseline versions in force for this requirement version. */
  configurationBaseline?: Record<string, number | string>;
}

export interface PlcTraceAssessment {
  requirementCode: string;
  version: number;
  complete: boolean;
  gaps: string[];
  /** Evidence verified against exactly this version: the only evidence
   * that counts. */
  countingEvidenceIds: string[];
  /** Evidence from an older version: preserved, flagged for re-review,
   * never counted for this version. */
  evidenceNeedingReReviewIds: string[];
  acceptanceCounts: boolean;
  preservedPriorDecision: PlcAcceptanceDecision | null;
  configurationBaseline: Record<string, number | string>;
  fingerprint: string;
  automation: { triggers: string[]; notifications: string[]; reports: string[]; aiAsk: string; mobile: string };
}

const automationFor = (settings: PlcTraceSettings) => ({
  triggers: [
    'requirement_version_approved -> open trace chain, link stage/gate/WBS/task',
    'evidence_verified -> re-assess chain, notify acceptance decider when complete',
    'requirement_version_changed -> flag old evidence for re-review, keep prior decision, open change impact (PLC-072)',
    'acceptance_decided -> update gate pack and handover readiness, never auto-close',
    'evidence_re_review_overdue -> escalate to owner (expiry escalates, never approves)',
  ],
  notifications: settings.notificationChannels.map((c) => `unified-centre:${c}`),
  reports: ['traceability matrix by stage/gate/WBS', 'evidence re-review ageing', 'handover/closure readiness'],
  aiAsk: 'read-only explanation and proposal over the trace chain; never approves or decides',
  mobile: settings.mobileEvidenceCapture
    ? 'view chain and capture evidence offline-sync; never approves a gate, acceptance or closure'
    : 'view chain only',
});

/** Topic 1: approved requirement + version -> stage/gate -> WBS/task ->
 * evidence/test -> acceptance decision -> change. A gap is named, never
 * hidden; only current-version verified evidence and a current-version
 * acceptance decision count. */
export function assessPlcRequirementTrace(
  trace: PlcRequirementTrace,
  settings: PlcTraceSettings = PLC_TRACE_SETTINGS_DEFAULTS,
): PlcTraceAssessment {
  req(trace.projectId, 'projectId'); req(trace.requirementId, 'requirementId');
  req(trace.requirementCode, 'requirementCode');
  if (!Number.isInteger(trace.version) || trace.version < 1) fail('requirement version must be a positive integer');
  const gaps: string[] = [];
  if (settings.requireApprovedRequirement && (!trace.approved || !trace.approvalDecisionId)) {
    gaps.push('requirement version is not approved by a recorded decision');
  }
  if (settings.requireStageGateWbsTask) {
    if (!trace.stageCode) gaps.push('no PLC stage linked');
    if (!trace.gateKey) gaps.push('no gate linked');
    if (!trace.wbsPackageCode) gaps.push('no WBS package linked (#3873)');
    if (!trace.taskIds?.length) gaps.push('no task linked');
  }
  const evidence = trace.evidence ?? [];
  for (const e of evidence) {
    req(e.id, 'evidence id');
    if (!Number.isInteger(e.requirementVersion) || e.requirementVersion < 1) fail(`evidence ${e.id} names its requirement version`);
    if (!Number.isInteger(e.pinnedVersion) || e.pinnedVersion < 1) fail(`evidence ${e.id} pins its document/record version (PLC-077)`);
  }
  const counting = evidence.filter((e) => e.requirementVersion === trace.version && e.status === 'verified');
  const needingReReview = evidence.filter((e) => e.requirementVersion < trace.version);
  if (settings.requireVerifiedEvidence && counting.length === 0) {
    gaps.push(needingReReview.length
      ? 'only older-version evidence exists; it needs re-review and does not count for this version'
      : 'no verified evidence/test for this requirement version');
  }
  const decision = trace.acceptanceDecision ?? null;
  const acceptanceCounts = !!decision && decision.requirementVersion === trace.version
    && decision.verdict !== 'rejected';
  if (settings.requireAcceptanceDecision && !acceptanceCounts) {
    gaps.push(decision && decision.requirementVersion < trace.version
      ? 'acceptance decision belongs to an older version; preserved, but a new decision is required'
      : 'no acceptance decision for this requirement version');
  }
  const configurationBaseline = trace.configurationBaseline ?? {};
  return {
    requirementCode: trace.requirementCode,
    version: trace.version,
    complete: gaps.length === 0,
    gaps,
    countingEvidenceIds: counting.map((e) => e.id),
    evidenceNeedingReReviewIds: needingReReview.map((e) => e.id),
    acceptanceCounts,
    preservedPriorDecision: decision && decision.requirementVersion < trace.version ? decision : null,
    configurationBaseline,
    fingerprint: plcFingerprint({ trace, counting: counting.map((e) => e.id) }),
    automation: automationFor(settings),
  };
}

/** Version change through an approved change request (PLC-072, #3915):
 * the prior acceptance decision is preserved exactly, its evidence is
 * flagged for re-review, and nothing old counts for the new version. */
export function planPlcRequirementVersionChange(input: {
  previous: PlcRequirementTrace;
  newVersion: number;
  changeRequestId: string;
  changeApproved: boolean;
  settings?: PlcTraceSettings;
}): PlcTraceAssessment & { previousVersion: number; changeRequestId: string; newAcceptanceRequired: true } {
  const settings = input.settings ?? PLC_TRACE_SETTINGS_DEFAULTS;
  req(input.changeRequestId, 'changeRequestId');
  if (!input.changeApproved) fail('a new requirement version is created only by an approved change request (PLC-072)');
  if (input.newVersion !== input.previous.version + 1) {
    fail(`new requirement version must be ${input.previous.version + 1}, not ${input.newVersion}`);
  }
  const next: PlcRequirementTrace = {
    ...input.previous,
    version: input.newVersion,
    approved: true,
    approvalDecisionId: input.changeRequestId,
    changeRequestId: input.changeRequestId,
    // Prior decision and evidence stay on the chain, pinned to their
    // version; assess() refuses to count them for the new version.
    acceptanceDecision: input.previous.acceptanceDecision ?? null,
    evidence: input.previous.evidence ?? [],
  };
  return {
    ...assessPlcRequirementTrace(next, settings),
    previousVersion: input.previous.version,
    changeRequestId: input.changeRequestId,
    newAcceptanceRequired: true,
  };
}

/** Topic 4: the charter is a generated view over the frozen decision pack
 * (PLC-023), staged fields (PLC-044) and gate feasibility review
 * (PLC-073). It is never edited in place; a material change goes through
 * a change request and regenerates the view with a new fingerprint. */
export function buildPlcGeneratedCharter(input: {
  projectId: string;
  projectCode: string;
  title: string;
  ownerId?: string;
  scopeIn?: string[];
  scopeOut?: string[];
  stageCode: string;
  lifecycleVersion: number;
  decisionPackFingerprint: string;
  feasibilityVerdict?: 'continue' | 'modify' | 'stop';
  feasibilityJustification?: string;
  budgetRef?: string;
  contractRef?: string;
  targetDates?: Record<string, string>;
  requirementCodes?: string[];
}): Record<string, unknown> {
  req(input.projectId, 'projectId'); req(input.projectCode, 'projectCode');
  req(input.title, 'title'); req(input.stageCode, 'stageCode');
  req(input.decisionPackFingerprint, 'decisionPackFingerprint (frozen pack, PLC-023)');
  const gaps: string[] = [];
  if (!input.ownerId) gaps.push('owner required before submit (PLC-044)');
  if (!input.scopeIn?.length) gaps.push('scope-in required before submit (PLC-044)');
  if (!input.feasibilityVerdict || !input.feasibilityJustification?.trim()) {
    gaps.push('updated feasibility review required; the initiation justification is never copied (PLC-073)');
  }
  if (input.feasibilityVerdict === 'stop') gaps.push('feasibility verdict is stop; charter cannot be issued');
  const charter = {
    kind: 'generated_charter_view',
    projectId: input.projectId, projectCode: input.projectCode, title: input.title,
    ownerId: input.ownerId ?? null, scopeIn: input.scopeIn ?? [], scopeOut: input.scopeOut ?? [],
    stageCode: input.stageCode, lifecycleVersion: input.lifecycleVersion,
    decisionPackFingerprint: input.decisionPackFingerprint,
    feasibility: { verdict: input.feasibilityVerdict ?? null, justification: input.feasibilityJustification ?? null },
    budgetRef: input.budgetRef ?? null, contractRef: input.contractRef ?? null,
    targetDates: input.targetDates ?? {}, requirementCodes: input.requirementCodes ?? [],
    generatedOnly: true, editableInPlace: false,
    changeRoute: 'approved change request in #3915, then regenerate (PLC-072)',
    gaps, issuable: gaps.length === 0,
  };
  return { ...charter, fingerprint: plcFingerprint(charter) };
}

/** Topic 3: operations handover and closure in PLC context. Operational
 * go-live and technical acceptance are different milestones (PLC-005);
 * open conditional-pass conditions (PLC-022) and live exceptions
 * (PLC-025) block closure; project states move only by decision
 * (PLC-048, consumed). Closure here is readiness only: the closure
 * decision itself stays with #3915. */
export function assessPlcHandoverClosure(input: {
  projectId: string;
  traces: PlcRequirementTrace[];
  operationalGoLive?: { evidenceId: string; date: string; operationsOwnerId?: string } | null;
  technicalAcceptance?: { evidenceId: string; date: string; decisionId: string } | null;
  openConditions?: Array<{ id: string; ownerId: string; dueAt: string }>;
  liveExceptions?: Array<{ id: string; kind: string; expiresAt: string }>;
  benefitsFollowUp?: { ownerId: string; reviewDate: string } | null;
  settings?: PlcTraceSettings;
}): Record<string, unknown> {
  const settings = input.settings ?? PLC_TRACE_SETTINGS_DEFAULTS;
  req(input.projectId, 'projectId');
  const assessments = input.traces.map((t) => assessPlcRequirementTrace(t, settings));
  const blockers: string[] = [];
  const incomplete = assessments.filter((a) => !a.complete);
  if (!assessments.length) blockers.push('no requirement trace chain exists');
  for (const a of incomplete) blockers.push(`${a.requirementCode} v${a.version}: ${a.gaps.join('; ')}`);
  const goLive = input.operationalGoLive ?? null;
  const acceptance = input.technicalAcceptance ?? null;
  if (!goLive) blockers.push('operational go-live milestone missing (PLC-005)');
  if (goLive && settings.handoverRequiresOperationsOwner && !goLive.operationsOwnerId) {
    blockers.push('handover requires a named operations owner');
  }
  if (!acceptance) blockers.push('technical acceptance milestone missing; go-live never substitutes for it (PLC-005)');
  if (goLive && acceptance && goLive.evidenceId === acceptance.evidenceId) {
    blockers.push('go-live and technical acceptance must have separate evidence (PLC-005)');
  }
  for (const c of input.openConditions ?? []) {
    blockers.push(`conditional-pass condition ${c.id} is open (owner ${c.ownerId}, due ${c.dueAt}) (PLC-022)`);
  }
  for (const e of input.liveExceptions ?? []) {
    if (['safety', 'technical-acceptance', 'separation-of-duties'].includes(e.kind)) {
      fail(`no exception covers ${e.kind} (PLC-025)`);
    }
    blockers.push(`live exception ${e.id} (${e.kind}) until ${e.expiresAt} (PLC-025)`);
  }
  if (settings.closureRequiresBenefitsFollowUp && !input.benefitsFollowUp) {
    blockers.push('benefits follow-up owner and review date required before closure (PLC-048)');
  }
  const readyForHandover = !!goLive && (!settings.handoverRequiresOperationsOwner || !!goLive.operationsOwnerId)
    && incomplete.length === 0;
  return {
    projectId: input.projectId,
    readyForHandover,
    readyForClosure: blockers.length === 0,
    blockers,
    traces: assessments,
    milestones: {
      operationalGoLive: goLive, technicalAcceptance: acceptance,
      substitutes: false, separateEvidence: true, separateDecision: true,
    },
    closureDecisionOwner: '#3915 change/closure; this assessment never closes a project by itself',
    automation: automationFor(settings),
  };
}

export function plcTraceCatalogue() {
  return {
    topics: PLC_TRACE_TOPICS,
    settingsDefaults: PLC_TRACE_SETTINGS_DEFAULTS,
    locked: PLC_TRACE_LOCKED,
    settingsLevels: ['global', 'tenant', 'project', 'role', 'user'],
    permissions: 'real module.action grid (approvals/deliverables/acceptance_tests); scope server-derived',
    relations: [
      'requirement version -> PLC stage/gate (#3916)',
      'requirement -> WBS package/task (#3873, PLC-029/076)',
      'evidence -> pinned document/record version (PLC-077)',
      'version change -> approved change request and new baseline (#3915, PLC-072)',
      'acceptance -> gate decision pack (PLC-023) and handover readiness',
    ],
    configurationManagement:
      'candidate deleted: pinned template/settings/document/baseline versions already cover it; exposed as configurationBaseline snapshot, no new engine, no new count',
    officialTemplates: 'PLC context only: plc-template-wiring catalogue (PLC-004/006/008)',
    tailoring: 'PLC-007/010-015 in plc-foundation-rules and plc-template-wiring',
  };
}
